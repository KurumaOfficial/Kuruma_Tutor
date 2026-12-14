package site

import (
	"context"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"ivankhm.com/kuruma-tutor/internal/domain"
	"ivankhm.com/kuruma-tutor/internal/quiz"
)

// The tutor runs one browser at a time. Only the initiating session can see
// its latest screenshot, including after a reload. Nothing is written to Sheets.
type quizManager struct {
	mu      sync.Mutex
	current *quizJob
	closing bool
}

type quizJob struct {
	owner    string
	cancel   context.CancelFunc
	finished chan struct{}
	status   quizStatus
}

type quizStatus struct {
	ID    string `json:"id,omitempty"`
	State string `json:"state"`
	quiz.Progress
}

func (m *quizManager) shutdown() error {
	m.mu.Lock()
	m.closing = true
	job := m.current
	if job != nil {
		job.cancel()
	}
	m.mu.Unlock()
	if job != nil {
		select {
		case <-job.finished:
		case <-time.After(5 * time.Second):
		}
	}
	return nil
}

func (m *quizManager) forget(owner string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if j := m.current; j != nil && j.owner == owner {
		j.cancel()
		j.owner = ""
		j.status.Progress = quiz.Progress{}
	}
}

func (s *server) startQuiz(c fiber.Ctx) error {
	if s.cfg.Quiz == nil {
		return fail(c, 503, "quiz_disabled", "Сервис тестов отключён.")
	}
	var in quiz.Input
	if err := readJSON(c, &in); err != nil {
		return err
	}
	if !in.Normalize() {
		return domain.Invalid("Проверьте ссылку, имя и фамилию.")
	}
	m := &s.quizzes
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closing || (m.current != nil && m.current.status.State == "running") {
		return fail(c, 409, "quiz_busy", "Уже выполняется тест.")
	}
	user, ok := s.sessions.find(c)
	if !ok || user.csrf != sessionFrom(c).csrf {
		return fail(c, 401, "unauthorized", "Сессия истекла.")
	}
	if ok, retry := s.limit.allow("quiz-global", 6, time.Hour); !ok {
		return tooMany(c, retry)
	}
	ctx, cancel := context.WithDeadline(context.Background(), minDeadline(user.expires, time.Now().Add(15*time.Minute)))
	job := &quizJob{owner: user.csrf, cancel: cancel, finished: make(chan struct{}), status: quizStatus{ID: domain.RandomToken(16), State: "running"}}
	m.current = job
	go m.execute(ctx, job, in, s.cfg.Quiz)
	return c.Status(202).JSON(job.status)
}

func minDeadline(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

func (m *quizManager) execute(ctx context.Context, job *quizJob, in quiz.Input, run quiz.Runner) {
	state := "browser"
	defer func() {
		if recover() != nil {
			state = "browser"
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		switch ctx.Err() {
		case context.Canceled:
			state = "stopped"
		case context.DeadlineExceeded:
			state = "limit"
		}
		job.cancel()
		job.status.State = state
		close(job.finished)
		id := job.status.ID
		time.AfterFunc(10*time.Minute, func() {
			m.mu.Lock()
			defer m.mu.Unlock()
			if m.current != nil && m.current.status.ID == id {
				m.current = nil
			}
		})
	}()
	state = run(ctx, in, func(progress quiz.Progress) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if ctx.Err() == nil {
			job.status.Progress = progress
		}
	})
}

func (s *server) quizStatus(c fiber.Ctx) error {
	m := &s.quizzes
	m.mu.Lock()
	defer m.mu.Unlock()
	if j := m.current; j != nil && j.owner == sessionFrom(c).csrf {
		return c.JSON(j.status)
	}
	return c.JSON(quizStatus{State: "idle"})
}

func (s *server) quizFrame(c fiber.Ctx) error {
	m := &s.quizzes
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.current
	if j == nil || j.owner != sessionFrom(c).csrf || j.status.ID != c.Params("id") || len(j.status.Frame) == 0 {
		return fiber.ErrNotFound
	}
	c.Set(fiber.HeaderContentType, "image/jpeg")
	return c.Send(j.status.Frame)
}

func (s *server) stopQuiz(c fiber.Ctx) error {
	m := &s.quizzes
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.current
	if j == nil || j.owner != sessionFrom(c).csrf || j.status.ID != c.Params("id") {
		return fiber.ErrNotFound
	}
	j.cancel()
	if j.status.State != "running" {
		m.current = nil
	}
	return c.SendStatus(204)
}
