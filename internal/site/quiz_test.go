package site

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"ivankhm.com/kuruma-tutor/internal/quiz"
)

const quizRoute = "/api/v1/quiz/run"
const quizSessionRoute = "/api/v1/quiz/session"
const quizBody = `{"url":"https://naurok.com.ua/test/join?gamecode=1234567","name":"Student Example","lang":"en"}`

func quizLogin(t *testing.T, app *fiber.App) map[string]string {
	t.Helper()
	response := request(t, app, "POST", "/api/v1/admin/login", `{"password":"isolated-test-password"}`, nil)
	requireCode(t, response, 200)
	return map[string]string{"Cookie": cookieName + "=" + response.cookies[0].Value, "X-CSRF-Token": readResponse[map[string]string](t, response)["csrfToken"]}
}

func TestQuizJobLifecycle(t *testing.T) {
	cfg := testConfig()
	ready, stop := make(chan struct{}, 2), make(chan struct{}, 2)
	cfg.Quiz = func(ctx context.Context, in quiz.Input, report func(quiz.Progress)) string {
		report(quiz.Progress{Step: 1, Frame: []byte("private-frame"), Action: "reading"})
		ready <- struct{}{}
		<-ctx.Done()
		stop <- struct{}{}
		return "stopped"
	}
	app, _ := testApp(t, cfg)
	defer app.Shutdown()
	owner, other := quizLogin(t, app), quizLogin(t, app)
	requireCode(t, request(t, app, "GET", quizSessionRoute, "", nil), 401)
	requireCode(t, request(t, app, "GET", quizSessionRoute, "", owner), 200)
	requireCode(t, request(t, app, "GET", quizRoute, "", nil), 401)
	requireCode(t, request(t, app, "POST", quizRoute, quizBody, map[string]string{"Cookie": owner["Cookie"]}), 403)
	requireCode(t, request(t, app, "POST", quizRoute, strings.Replace(quizBody, "naurok.com.ua", "example.org", 1), owner), 400)
	for _, action := range []string{"stop", "logout"} {
		response := request(t, app, "POST", quizRoute, quizBody, owner)
		requireCode(t, response, 202)
		id := readResponse[quizStatus](t, response).ID
		select {
		case <-ready:
		case <-time.After(time.Second):
			t.Fatal("job did not start")
		}
		path := quizRoute + "/" + id
		requireCode(t, request(t, app, "POST", quizRoute, quizBody, owner), 409)
		requireCode(t, request(t, app, "GET", path+"/frame", "", other), 404)
		requireCode(t, request(t, app, "DELETE", path, "", other), 404)
		if status := readResponse[quizStatus](t, request(t, app, "GET", quizRoute, "", other)); status.State != "idle" || status.ID != "" {
			t.Fatal("another login saw the active job")
		}
		image := request(t, app, "GET", path+"/frame", "", owner)
		if image.body != "private-frame" || image.headers.Get("Cache-Control") != "no-store" {
			t.Fatal("frame was not returned privately")
		}
		if action == "stop" {
			requireCode(t, request(t, app, "DELETE", path, "", owner), 204)
		} else {
			requireCode(t, request(t, app, "POST", "/api/v1/admin/logout", "", owner), 204)
		}
		select {
		case <-stop:
		case <-time.After(time.Second):
			t.Fatal("worker did not stop")
		}
		if action == "logout" {
			requireCode(t, request(t, app, "GET", path+"/frame", "", owner), 401)
			continue
		}
		deadline := time.Now().Add(time.Second)
		for readResponse[quizStatus](t, request(t, app, "GET", quizRoute, "", owner)).State != "stopped" {
			if time.Now().After(deadline) {
				t.Fatal("stop not reflected in status")
			}
			time.Sleep(time.Millisecond)
		}
		requireCode(t, request(t, app, "DELETE", path, "", owner), 204)
		requireCode(t, request(t, app, "GET", path+"/frame", "", owner), 404)
	}
}

func TestDirectQuizSessions(t *testing.T) {
	cfg := testConfig()
	cfg.QuizDirectEnabled = true
	cfg.Quiz = func(_ context.Context, in quiz.Input, report func(quiz.Progress)) string {
		grade, correct := 10.5, 0
		report(quiz.Progress{Step: 4, Action: "done", Result: &quiz.Result{Grade: &grade, Correct: &correct}, Frame: []byte("snapshot of " + in.Name)})
		return "done"
	}
	app, _ := testApp(t, cfg)
	defer app.Shutdown()
	visitor := func() map[string]string {
		res := request(t, app, "GET", quizSessionRoute, "", nil)
		requireCode(t, res, 200)
		if len(res.cookies) != 1 {
			t.Fatal("expected a dedicated quiz cookie")
		}
		cookie := res.cookies[0]
		if cookie.Name == cookieName || cookie.Path != "/api/v1/quiz" || !cookie.HttpOnly || !strings.Contains(res.body, `"quizEnabled":true`) {
			t.Fatal("invalid quiz session scope")
		}
		session := readResponse[struct {
			Token string `json:"csrfToken"`
		}](t, res)
		return map[string]string{"Cookie": cookie.Name + "=" + cookie.Value, "X-CSRF-Token": session.Token}
	}
	first, second := visitor(), visitor()
	requireCode(t, request(t, app, "GET", "/api/v1/admin/bookings", "", first), 401)
	requireCode(t, request(t, app, "GET", quizRoute, "", nil), 401)
	requireCode(t, request(t, app, "POST", quizRoute, quizBody, map[string]string{"Cookie": first["Cookie"]}), 403)
	start := func(auth map[string]string, name string) string {
		submitted := request(t, app, "POST", quizRoute, strings.Replace(quizBody, "Student Example", name, 1), auth)
		requireCode(t, submitted, 202)
		id := readResponse[quizStatus](t, submitted).ID
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			res := request(t, app, "GET", quizRoute, "", auth)
			requireCode(t, res, 200)
			status := readResponse[quizStatus](t, res)
			if status.State == "done" {
				if status.ID != id || status.Result == nil || status.Result.Grade == nil || *status.Result.Grade != 10.5 || status.Result.Correct == nil || *status.Result.Correct != 0 || strings.Contains(res.body, name) {
					t.Fatalf("unexpected result %s", res.body)
				}
				return quizRoute + "/" + id + "/frame?final=1&download=1"
			}
			time.Sleep(time.Millisecond)
		}
		t.Fatal("the quiz never completed")
		return ""
	}
	path1 := start(first, "Олена")
	path2 := start(second, "Іван")
	requireCode(t, request(t, app, "GET", path1, "", second), 404)
	requireCode(t, request(t, app, "GET", path2, "", first), 404)
	frame := request(t, app, "GET", path1, "", first)
	requireCode(t, frame, 200)
	if frame.body != "snapshot of Олена" || frame.headers.Get("Cache-Control") != "no-store" || frame.headers.Get("Content-Type") != "image/jpeg" || !strings.Contains(frame.headers.Get("Content-Disposition"), "attachment") {
		t.Fatal("first participant lost the final screenshot")
	}
	if len(request(t, app, "GET", quizSessionRoute, "", first).cookies) > 0 {
		t.Fatal("reload replaced the quiz session")
	}
	requireCode(t, request(t, app, "DELETE", strings.Split(path1, "/frame")[0], "", first), 204)
	requireCode(t, request(t, app, "GET", path1, "", first), 404)
	requireCode(t, request(t, app, "GET", path2, "", second), 200)
}

func TestQuizConfiguration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sample.key")
	key := "sk-" + strings.Repeat("z", 30)
	if err := os.WriteFile(path, []byte(key+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DEEPSEEK_API_KEY", "")
	t.Setenv("DEEPSEEK_API_KEY_FILE", path)
	run, err := quizFromEnv()
	if err != nil || run == nil {
		t.Fatal("file configuration failed")
	}
	t.Setenv("DEEPSEEK_API_KEY", key)
	if _, err := quizFromEnv(); err == nil || strings.Contains(err.Error(), key) {
		t.Fatal("ambiguous key sources")
	}
	t.Setenv("DEEPSEEK_API_KEY_FILE", "")
	cfg := testConfig()
	cfg.Quiz, err = quizFromEnv()
	if err != nil || cfg.Quiz == nil {
		t.Fatal(err)
	}
	app, _ := testApp(t, cfg)
	owner := quizLogin(t, app)
	for _, path := range []string{"/", "/admin", "/tests", "/api/v1/admin/session", quizSessionRoute, quizRoute} {
		res := request(t, app, "GET", path, "", owner)
		if strings.Contains(res.body, key) {
			t.Fatal("server-only key in response")
		}
	}
	demo, _ := testApp(t, testConfig())
	requireCode(t, request(t, demo, "POST", quizRoute, quizBody, quizLogin(t, demo)), 503)
}
