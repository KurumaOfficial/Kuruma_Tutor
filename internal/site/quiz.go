package site

import (
	"context"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"ivankhm.com/kuruma-tutor/internal/domain"
	"ivankhm.com/kuruma-tutor/internal/quiz"
)

// One Chromium process at a time. Keep each visitor's last result independent
// so the next visitor can't displace a screenshot before it is downloaded.
type quizManager struct {
	mu      sync.Mutex
	current *quizJob
	results map[string]quizStatus
	closing bool
}

type quizJob struct {
	owner    string
	cancel   context.CancelFunc
	finished chan struct{}
	started  time.Time
	status   quizStatus
}

type quizStatus struct {
	ID      string `json:"id,omitempty"`
	State   string `json:"state"`
	Elapsed int    `json:"elapsedSeconds"`
	quiz.Progress
}

func (s *server) quizSession(c fiber.Ctx) error {
	entry, ok := s.quizSessions.find(c)
	if !ok {
		if !s.cfg.QuizDirectEnabled {
			return fail(c, 401, "unauthorized", "Войдите в кабинет.")
		}
		if ok, retry := s.limit.allow("quiz-visitor:"+s.ip(c), 20, time.Hour); !ok {
			return tooMany(c, retry)
		}
		entry, ok = s.quizSessions.issue(c)
		if !ok {
			return tooMany(c, 60)
		}
	}
	return c.JSON(fiber.Map{"csrfToken": entry.csrf, "demo": s.cfg.Demo, "quizEnabled": s.cfg.Quiz != nil})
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
	delete(m.results, owner)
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
	if m.closing || m.current != nil {
		return fail(c, 409, "quiz_busy", "Уже выполняется тест.")
	}
	user, ok := s.quizSessions.find(c)
	if !ok || user.csrf != sessionFrom(c).csrf {
		return fail(c, 401, "unauthorized", "Сессия истекла.")
	}
	if ok, retry := s.limit.allow("quiz-global", 6, time.Hour); !ok {
		return tooMany(c, retry)
	}
	started := time.Now()
	ctx, cancel := context.WithDeadline(context.Background(), minDeadline(user.expires, started.Add(15*time.Minute)))
	job := &quizJob{owner: user.csrf, started: started, cancel: cancel, finished: make(chan struct{}), status: quizStatus{ID: domain.RandomToken(16), State: "running"}}
	delete(m.results, user.csrf)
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
		job.status.Elapsed = int(time.Since(job.started).Seconds())
		m.current = nil
		close(job.finished)
		if job.owner == "" || m.closing {
			return
		}
		if m.results == nil {
			m.results = make(map[string]quizStatus)
		}
		owner, id := job.owner, job.status.ID
		m.results[owner] = job.status
		time.AfterFunc(10*time.Minute, func() {
			m.mu.Lock()
			defer m.mu.Unlock()
			if m.results[owner].ID == id {
				delete(m.results, owner)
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

func (m *quizManager) snapshot(owner string) quizStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	if j := m.current; j != nil && j.owner == owner {
		status := j.status
		status.Elapsed = int(time.Since(j.started).Seconds())
		return status
	}
	if result, ok := m.results[owner]; ok {
		return result
	}
	return quizStatus{State: "idle"}
}

func (s *server) quizStatus(c fiber.Ctx) error {
	return c.JSON(s.quizzes.snapshot(sessionFrom(c).csrf))
}

func (s *server) quizFrame(c fiber.Ctx) error {
	status := s.quizzes.snapshot(sessionFrom(c).csrf)
	if status.ID != c.Params("id") || len(status.Frame) == 0 || (c.Query("final") == "1" && status.State != "done") {
		return fiber.ErrNotFound
	}
	c.Set("X-Robots-Tag", "noindex, noarchive")
	if c.Query("download") == "1" && status.State == "done" {
		c.Set(fiber.HeaderContentDisposition, `attachment; filename="kuruma-result.jpg"`)
	}
	c.Set(fiber.HeaderContentType, "image/jpeg")
	return c.Send(status.Frame)
}

func (s *server) stopQuiz(c fiber.Ctx) error {
	m := &s.quizzes
	m.mu.Lock()
	defer m.mu.Unlock()
	owner, id := sessionFrom(c).csrf, c.Params("id")
	if j := m.current; j != nil && j.owner == owner && j.status.ID == id {
		j.cancel()
	} else if m.results[owner].ID == id {
		delete(m.results, owner)
	} else {
		return fiber.ErrNotFound
	}
	return c.SendStatus(204)
}
