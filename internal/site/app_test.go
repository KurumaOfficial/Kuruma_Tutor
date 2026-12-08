package site

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"ivankhm.com/kuruma-tutor/internal/domain"
	"ivankhm.com/kuruma-tutor/internal/store"
)

const testOrigin = "https://ivankhm.com"

func testConfig() Config {
	fixed := time.Date(2027, 3, 26, 12, 0, 0, 0, time.UTC)
	return Config{Environment: "benchmark", Demo: true, Origin: testOrigin, AdminPassword: "isolated-test-password", SessionSecret: "test sessions", BookingSecret: "test idempotency", Now: func() time.Time { return fixed }}
}
func testApp(t *testing.T, cfg Config) (*fiber.App, *store.Memory) {
	t.Helper()
	repo := store.NewMemory()
	app, err := NewApp(cfg, repo, nil)
	if err != nil {
		t.Fatal(err)
	}
	return app, repo
}

type result struct {
	code    int
	body    string
	headers http.Header
	cookies []*http.Cookie
}

func request(t *testing.T, app *fiber.App, method, path, body string, headers map[string]string) result {
	t.Helper()
	req := httptest.NewRequest(method, testOrigin+path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	response, err := app.Test(req, fiber.TestConfig{Timeout: 10 * time.Second})
	if err != nil {
		t.Error(err)
		return result{}
	}
	defer response.Body.Close()
	bytes, _ := io.ReadAll(response.Body)
	return result{response.StatusCode, string(bytes), response.Header, response.Cookies()}
}
func requireCode(t *testing.T, got result, want int) {
	t.Helper()
	if got.code != want {
		t.Fatalf("status = %d, want %d; %s", got.code, want, got.body)
	}
}
func readResponse[T any](t *testing.T, r result) T {
	t.Helper()
	var got T
	if err := json.Unmarshal([]byte(r.body), &got); err != nil {
		t.Fatal(err)
	}
	return got
}

const validBooking = `{"date":"2027-03-26","time":"17:30","name":"Student Alpha","email":"alpha@example.com","topic":"=1+1","note":"Заметка, с запятой"}`

func TestBookingClosesAtLessonStart(t *testing.T) {
	now := time.Date(2027, 3, 26, 16, 30, 0, 0, time.UTC)
	for _, tc := range []struct {
		label string
		when  time.Time
		want  int
	}{
		{"one second before", now.Add(-time.Second), http.StatusCreated},
		{"at start", now, http.StatusConflict},
		{"after start", now.Add(time.Second), http.StatusConflict},
	} {
		t.Run(tc.label, func(t *testing.T) {
			cfg := testConfig()
			cfg.Now = func() time.Time { return tc.when }
			app, _ := testApp(t, cfg)
			got := request(t, app, "POST", "/api/v1/bookings", validBooking, map[string]string{"Idempotency-Key": "start-boundary"})
			requireCode(t, got, tc.want)
		})
	}
}

func TestBookingConcurrentIdempotencyAndExports(t *testing.T) {
	app, repo := testApp(t, testConfig())
	var group sync.WaitGroup
	results := make(chan struct {
		id     string
		result result
	}, 24)
	for i := range 24 {
		group.Go(func() {
			id := fmt.Sprint("concurrent-", i)
			results <- struct {
				id     string
				result result
			}{id, request(t, app, "POST", "/api/v1/bookings", validBooking, map[string]string{"Idempotency-Key": id})}
		})
	}
	group.Wait()
	close(results)
	confirmed, key := 0, ""
	var data domain.Confirmation
	for item := range results {
		switch item.result.code {
		case 201:
			confirmed++
			key = item.id
			data = readResponse[domain.Confirmation](t, item.result)
		case 409, 503:
		default:
			t.Errorf("unexpected response %+v", item.result)
		}
	}
	if confirmed != 1 || data.EmailStatus != "disabled" {
		t.Fatalf("confirmed %d, response %+v", confirmed, data)
	}
	same := request(t, app, "POST", "/api/v1/bookings", validBooking, map[string]string{"Idempotency-Key": key})
	requireCode(t, same, 200)
	if got := readResponse[domain.Confirmation](t, same); got != data {
		t.Fatalf("replay changed response: %+v", got)
	}
	requireCode(t, request(t, app, "POST", "/api/v1/bookings", strings.Replace(validBooking, "Student Alpha", "Student Beta", 1), map[string]string{"Idempotency-Key": key}), 409)
	ics := request(t, app, "GET", data.CalendarURL, "", nil)
	requireCode(t, ics, 200)
	if strings.Contains(ics.body, "Student") || strings.Contains(ics.body, "example.com") ||
		!strings.Contains(ics.body, "DTSTART:20270326T163000Z\r\nDTEND:20270326T173000Z\r\n") {
		t.Fatalf("unexpected ICS: %q", ics.body)
	}
	for _, line := range strings.Split(ics.body, "\r\n") {
		if len(line) > 75 {
			t.Fatal("ICS line too long")
		}
	}
	state, _ := repo.Read()
	if len(state.Bookings) != 1 || len(state.Events) != 2 {
		t.Fatal("duplicate booking or outbox events")
	}
	availability := request(t, app, "GET", "/api/v1/availability?from=2027-03-26&to=2027-03-27", "", nil)
	requireCode(t, availability, 200)
	if strings.Contains(availability.body, "Student") || strings.Contains(availability.body, "example.com") {
		t.Fatal("availability exposed contact data")
	}
}

func TestAdminSessionScheduleAndCancellation(t *testing.T) {
	cfg := testConfig()
	cfg.Environment = "production"
	cfg.Demo = false
	app, repo := testApp(t, cfg)
	requireCode(t, request(t, app, "GET", "/api/v1/admin/bookings", "", nil), 401)
	requireCode(t, request(t, app, "GET", "/admin/assets/files/example.js", "", nil), 404)
	loginBody := `{"password":"isolated-test-password"}`
	requireCode(t, request(t, app, "POST", "/api/v1/admin/login", loginBody, map[string]string{"Origin": "https://example.org"}), 403)
	login := request(t, app, "POST", "/api/v1/admin/login", loginBody, nil)
	requireCode(t, login, 200)
	session := login.cookies[0]
	if session.Name != "kt_session" || !session.HttpOnly || !session.Secure || session.Path != "/" || session.SameSite != http.SameSiteStrictMode {
		t.Fatalf("malformed session cookie: %+v", session)
	}
	csrf := readResponse[map[string]string](t, login)["csrfToken"]
	auth := map[string]string{"Cookie": session.Name + "=" + session.Value}
	requireCode(t, request(t, app, "PUT", "/api/v1/admin/blocks/2027-03-27", `{"reason":"Отпуск"}`, auth), 403)
	auth["X-CSRF-Token"] = csrf
	requireCode(t, request(t, app, "PUT", "/api/v1/admin/blocks/2027-03-27", `{"reason":"Отпуск"}`, auth), 204)
	requireCode(t, request(t, app, "POST", "/api/v1/bookings", strings.Replace(validBooking, `"2027-03-26","time":"17:30"`, `"2027-03-27","time":"11:00"`, 1), map[string]string{"Idempotency-Key": "blocked"}), 409)
	requireCode(t, request(t, app, "DELETE", "/api/v1/admin/blocks/2027-03-27", "", auth), 204)
	localizedBooking := strings.TrimSuffix(validBooking, "}") + `,"lang":"ua"}`
	booking := request(t, app, "POST", "/api/v1/bookings", localizedBooking, map[string]string{"Idempotency-Key": "valid"})
	requireCode(t, booking, 201)
	data := readResponse[domain.Confirmation](t, booking)
	csv := request(t, app, "GET", "/api/v1/admin/bookings.csv", "", auth)
	requireCode(t, csv, 200)
	if !strings.HasPrefix(csv.body, "\ufeffДата,Время,Имя,Email,Тема,Комментарий,Демо\r\n") || !strings.Contains(csv.body, "'=1+1") {
		t.Fatalf("export: %q", csv.body)
	}
	requireCode(t, request(t, app, "PUT", "/api/v1/admin/weekly", `{"weekly":{}}`, auth), 400)
	schedule := request(t, app, "GET", "/api/v1/admin/weekly", "", auth)
	if !strings.Contains(schedule.body, "17:30") {
		t.Fatal("invalid update changed the schedule")
	}
	for range 2 {
		requireCode(t, request(t, app, "POST", "/api/v1/admin/bookings/"+data.Booking.ID+"/cancel", "", auth), 204)
	}
	state, _ := repo.Read()
	if state.Bookings[0].Status != "cancelled" || state.Bookings[0].Lang != "uk" || state.Bookings[0].CancelledAt.IsZero() ||
		len(state.Events) != 4 || state.Events[3].ID != data.Booking.ID+":email_cancellation" {
		t.Fatal("missing or duplicate cancellation history")
	}
	requireCode(t, request(t, app, "GET", data.CalendarURL, "", nil), 404)
	requireCode(t, request(t, app, "POST", "/api/v1/bookings", validBooking, map[string]string{"Idempotency-Key": "fresh"}), 201)
	requireCode(t, request(t, app, "POST", "/api/v1/admin/demo/reset", "", auth), 404)
	requireCode(t, request(t, app, "POST", "/api/v1/admin/logout", "", auth), 204)
	requireCode(t, request(t, app, "GET", "/api/v1/admin/bookings", "", auth), 401)
}

func TestProductionRejectsTestStorageAndClock(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("STORE_DRIVER", "memory")
	if _, err := ConfigFromEnv(); err == nil {
		t.Fatal("enabled production memory")
	}
	t.Setenv("STORE_DRIVER", "sheets")
	t.Setenv("BENCHMARK_NOW", "2027-03-26T12:00:00Z")
	if _, err := ConfigFromEnv(); err == nil {
		t.Fatal("enabled production test clock")
	}
}

func TestCustomProjectsFlag(t *testing.T) {
	t.Setenv("APP_ENV", "benchmark")
	t.Setenv("STORE_DRIVER", "memory")
	t.Setenv("ADMIN_PASSWORD", "isolated-test-password")
	t.Setenv("SESSION_SECRET", "isolated-test-secret")
	for _, key := range []string{
		"ADMIN_PASSWORD_HASH", "BENCHMARK_NOW", "RESEND_API_KEY", "RESEND_FROM",
		"SMTP_ADDR", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID",
	} {
		t.Setenv(key, "")
	}
	hasBundle := CheckBundle() == nil
	for _, tc := range []struct {
		name, value string
		enabled     bool
	}{
		{"default", "", false},
		{"disabled", "0", false},
		{"enabled", "1", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("CUSTOM_PROJECTS_ENABLED", tc.value)
			cfg, err := ConfigFromEnv()
			if err != nil || cfg.CustomProjectsEnabled != tc.enabled {
				t.Fatalf("custom projects flag = %t, want %t: %v", cfg.CustomProjectsEnabled, tc.enabled, err)
			}
			if !hasBundle {
				return
			}
			app, _ := testApp(t, cfg)
			response := request(t, app, "GET", "/?custom-projects=1", "", nil)
			requireCode(t, response, 200)
			marker := fmt.Sprintf(`name="custom-projects" content="%t"`, tc.enabled)
			if !strings.Contains(response.body, marker) || strings.Contains(response.body, "KT_PUBLIC_") ||
				strings.Contains(response.body, "Telegram-ботів") != tc.enabled {
				t.Fatal("public metadata does not match the projects setting")
			}
		})
	}
	t.Setenv("CUSTOM_PROJECTS_ENABLED", "maybe")
	if _, err := ConfigFromEnv(); err == nil || !strings.Contains(err.Error(), "CUSTOM_PROJECTS_ENABLED") {
		t.Fatalf("unexpected error for invalid custom projects flag: %v", err)
	}
}

func TestResendConfiguration(t *testing.T) {
	t.Setenv("APP_ENV", "development")
	t.Setenv("STORE_DRIVER", "memory")
	t.Setenv("ADMIN_PASSWORD", "isolated-test-password")
	t.Setenv("ADMIN_PASSWORD_HASH", "")
	t.Setenv("SESSION_SECRET", "isolated-test-secret")
	t.Setenv("SMTP_ADDR", "unusable-legacy-smtp")
	t.Setenv("RESEND_API_KEY", "re_fixture")
	t.Setenv("RESEND_FROM", "")
	if _, err := ConfigFromEnv(); err == nil {
		t.Fatal("Resend was configured with a missing sender address")
	}
	t.Setenv("RESEND_FROM", "KURUMA Tutor <sender@example.test>")
	cfg, err := ConfigFromEnv()
	if err != nil || !cfg.Delivery.Enabled("email_confirmation") || cfg.Delivery.SMTP.Address != "" {
		t.Fatalf("valid Resend config should use Resend: %v", err)
	}
	t.Setenv("APP_ENV", "benchmark")
	if _, err = ConfigFromEnv(); err == nil || !strings.Contains(err.Error(), "external delivery disabled") {
		t.Fatalf("benchmark allowed external email delivery: %v", err)
	}
}
