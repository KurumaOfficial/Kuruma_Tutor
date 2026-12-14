package site

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/compress"
	"github.com/gofiber/fiber/v3/middleware/recover"
	"ivankhm.com/kuruma-tutor/internal/domain"
	"ivankhm.com/kuruma-tutor/internal/store"
)

type server struct {
	cfg                 Config
	repo                store.Repository
	sessions            *sessions
	quizSessions        *sessions
	password            passwordCheck
	limit               *limits
	authGate, writeGate chan struct{}
	wake                chan<- struct{}
	web                 *assets
	quizzes             quizManager
}
type errorResponse struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func fail(c fiber.Ctx, status int, code, message string) error {
	var body errorResponse
	body.Error.Code = code
	body.Error.Message = message
	return c.Status(status).JSON(body)
}
func handleError(c fiber.Ctx, err error) error {
	var typed *domain.Error
	if errors.As(err, &typed) {
		status := fiber.StatusBadRequest
		switch typed.Code {
		case "slot_conflict", "idempotency_conflict":
			status = fiber.StatusConflict
		case "not_found":
			status = fiber.StatusNotFound
		}
		return fail(c, status, typed.Code, typed.Message)
	}
	if errors.Is(err, domain.ErrUnavailable) {
		return fail(c, 503, "backend_unavailable", "Хранилище временно недоступно. Повторите попытку.")
	}
	var f *fiber.Error
	if errors.As(err, &f) && f.Code < 500 {
		switch f.Code {
		case 404:
			return fail(c, 404, "not_found", "Страница не найдена.")
		case 413:
			return fail(c, 413, "payload_too_large", "Слишком большой запрос.")
		default:
			return fail(c, f.Code, "invalid_request", "Запрос не принят.")
		}
	}
	slog.Error("request_failed", "method", c.Method())
	return fail(c, 500, "internal_error", "Сервис не смог обработать запрос.")
}

func NewApp(cfg Config, repo store.Repository, wake chan<- struct{}) (*fiber.App, error) {
	password, err := passwordVerifier(cfg)
	if err != nil {
		return nil, err
	}
	web, err := loadAssets(cfg.ContactEmail, cfg.CustomProjectsEnabled)
	if err != nil {
		return nil, err
	}
	s := &server{cfg: cfg, repo: repo, sessions: newSessions(cfg, cookieName, "/", sessionTTL), password: password, limit: newLimits(), authGate: make(chan struct{}, 2), writeGate: make(chan struct{}, 12), wake: wake, web: web}
	s.quizSessions = s.sessions
	if cfg.QuizDirectEnabled {
		s.quizSessions = newSessions(cfg, "kt_quiz", "/api/v1/quiz", time.Hour)
	}
	app := fiber.New(fiber.Config{
		AppName: "KURUMA Tutor", BodyLimit: 16 * 1024, ReadTimeout: 10 * time.Second, WriteTimeout: 24 * time.Second, IdleTimeout: 40 * time.Second,
		Concurrency: 512, ReadBufferSize: 8192, StrictRouting: true, CaseSensitive: true, ErrorHandler: handleError,
	})
	app.Use(recover.New(), s.headers)
	app.Hooks().OnPreShutdown(s.quizzes.shutdown)
	app.Get("/", s.home)
	app.Get("/brand/kuruma-logo.svg", s.brandLogo)
	app.Get("/brand/kuruma-logo-dark.svg", s.brandLogoDark)
	app.Get("/brand/kuruma-icon.svg", s.favicon)
	app.Get("/favicon.svg", s.favicon)
	app.Get("/favicon.ico", func(c fiber.Ctx) error { return c.Redirect().To("/favicon.svg") })
	app.Get("/robots.txt", func(c fiber.Ctx) error {
		c.Type("txt", "utf-8")
		return c.SendString("User-agent: *\nDisallow: /api/\nDisallow: /admin\n")
	})
	app.Get("/assets/files/:name", s.asset(web.public))
	app.Get("/login-assets/files/:name", s.asset(web.login))
	app.Get("/admin", s.adminPage)
	app.Get("/admin/assets/files/:name", s.privateAsset)
	app.Get("/tests", s.quizPage)
	app.Get("/tests/", s.quizPage)
	app.Get("/tests/assets/files/:name", s.quizAsset)
	app.Get("/api/v1/quiz/session", s.originGuard, s.rate("quiz-session", 60, time.Minute), s.quizSession)
	runs := app.Group("/api/v1/quiz/run", s.originGuard, s.quizSessions.requireSession, s.requireCSRF)
	runs.Get("", s.quizStatus)
	runs.Get("/:id/frame", s.quizFrame)
	runs.Post("", s.startQuiz)
	runs.Delete("/:id", s.stopQuiz)
	app.Get("/api/v1/health", s.health)
	app.Get("/api/v1/ready", s.ready)
	app.Get("/api/v1/availability", s.rate("availability", 180, time.Minute), compress.New(compress.Config{Level: compress.LevelBestSpeed}), s.availability)
	app.Post("/api/v1/bookings", s.originGuard, s.rate("booking", 16, time.Minute), s.writePermit, s.book)
	app.Get("/api/v1/calendar/:file", s.rate("calendar", 90, time.Minute), s.calendar)

	app.Post("/api/v1/admin/login", s.originGuard, s.rate("login", 6, 10*time.Minute), s.login)
	admin := app.Group("/api/v1/admin", s.sessions.requireSession, s.originGuard, s.requireCSRF)
	admin.Get("/session", func(c fiber.Ctx) error {
		return c.JSON(fiber.Map{"csrfToken": sessionFrom(c).csrf, "demo": cfg.Demo, "now": cfg.Now().UTC()})
	})
	admin.Post("/logout", s.logout)
	admin.Get("/bookings", s.adminBookings)
	admin.Post("/bookings/:id/cancel", s.writePermit, s.cancelBooking)
	admin.Get("/summary", s.summary)
	admin.Get("/weekly", s.getWeekly)
	admin.Put("/weekly", s.writePermit, s.setWeekly)
	admin.Get("/blocks", s.getBlocks)
	admin.Put("/blocks/:date", s.writePermit, s.setBlock)
	admin.Delete("/blocks/:date", s.writePermit, s.removeBlock)
	admin.Get("/bookings.csv", s.csv)
	if cfg.Demo {
		admin.Post("/demo/reset", s.writePermit, s.resetDemo)
	}
	return app, nil
}

func (s *server) headers(c fiber.Ctx) error {
	c.Set("X-Content-Type-Options", "nosniff")
	c.Set("X-Frame-Options", "DENY")
	c.Set("Referrer-Policy", "no-referrer")
	c.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	c.Set("Cross-Origin-Resource-Policy", "same-origin")
	c.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src https://www.google.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'")
	if s.cfg.Environment == "production" {
		c.Set("Strict-Transport-Security", "max-age=31536000")
	}
	c.Set(fiber.HeaderCacheControl, "no-store")
	return c.Next()
}
func (s *server) originGuard(c fiber.Ctx) error {
	origin := c.Get("Origin")
	if (origin != "" && origin != s.cfg.Origin) || c.Get("Sec-Fetch-Site") == "cross-site" {
		return fail(c, 403, "csrf_failed", "Запрос с другого сайта отклонён.")
	}
	return c.Next()
}
func sessionFrom(c fiber.Ctx) session {
	value, _ := c.Locals("kuruma-session").(session)
	return value
}
func (s *sessions) requireSession(c fiber.Ctx) error {
	entry, ok := s.find(c)
	if !ok {
		return fail(c, 401, "unauthorized", "Сессия истекла. Обновите страницу.")
	}
	c.Locals("kuruma-session", entry)
	return c.Next()
}
func (s *server) requireCSRF(c fiber.Ctx) error {
	if c.Method() == fiber.MethodGet || c.Method() == fiber.MethodHead {
		return c.Next()
	}
	if !equalSecret(c.Get("X-CSRF-Token"), sessionFrom(c).csrf) {
		return fail(c, 403, "csrf_failed", "Сессия запроса устарела. Обновите страницу.")
	}
	return c.Next()
}
func (s *server) ip(c fiber.Ctx) string {
	direct := c.RequestCtx().RemoteIP()
	if s.cfg.TrustLocalProxy && direct.IsLoopback() {
		if client := net.ParseIP(c.Get("X-Real-IP")); client != nil {
			return client.String()
		}
	}
	return direct.String()
}
func tooMany(c fiber.Ctx, retry int) error {
	c.Set(fiber.HeaderRetryAfter, strconvItoa(retry))
	return fail(c, 429, "rate_limit", "Слишком много запросов. Повторите позже.")
}
func (s *server) rate(kind string, max int, window time.Duration) fiber.Handler {
	return func(c fiber.Ctx) error {
		if s.cfg.Demo && kind == "booking" {
			return c.Next()
		}
		if ok, retry := s.limit.allow(kind+":"+s.ip(c), max, window); !ok {
			return tooMany(c, retry)
		}
		return c.Next()
	}
}
func (s *server) writePermit(c fiber.Ctx) error {
	select {
	case s.writeGate <- struct{}{}:
		defer func() { <-s.writeGate }()
		return c.Next()
	default:
		c.Set(fiber.HeaderRetryAfter, "3")
		return domain.ErrUnavailable
	}
}
func readJSON(c fiber.Ctx, dst any) error {
	kind, _, err := mime.ParseMediaType(c.Get(fiber.HeaderContentType))
	if err != nil || kind != "application/json" || c.Get("Content-Encoding") != "" {
		return domain.Invalid("Ожидается JSON.")
	}
	body := bytes.TrimSpace(c.BodyRaw())
	if len(body) == 0 || body[0] != '{' || !utf8.Valid(body) {
		return domain.Invalid("Ожидается объект JSON.")
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return domain.Invalid("Некорректные поля запроса.")
	}
	if err := dec.Decode(new(any)); err != io.EOF {
		return domain.Invalid("Ожидается один объект JSON.")
	}
	return nil
}

func (s *server) health(c fiber.Ctx) error {
	return c.JSON(fiber.Map{"status": "ok", "environment": s.cfg.Environment, "now": s.cfg.Now().UTC()})
}
func (s *server) ready(c fiber.Ctx) error {
	if !s.repo.Ready() {
		return domain.ErrUnavailable
	}
	return c.JSON(fiber.Map{"status": "ready"})
}
func (s *server) login(c fiber.Ctx) error {
	if ok, retry := s.limit.allow("login-global", 24, 5*time.Minute); !ok {
		return tooMany(c, retry)
	}
	input := struct {
		Password string `json:"password"`
	}{}
	if err := readJSON(c, &input); err != nil {
		return err
	}
	select {
	case s.authGate <- struct{}{}:
		defer func() { <-s.authGate }()
	default:
		return tooMany(c, 2)
	}
	if input.Password == "" || !s.password.matches(input.Password) {
		return fail(c, 401, "unauthorized", "Неверный пароль.")
	}
	previous, hadSession := s.sessions.find(c)
	entry, ok := s.sessions.issue(c)
	if hadSession {
		s.quizzes.forget(previous.csrf)
	}
	if !ok {
		return tooMany(c, 60)
	}
	return c.JSON(fiber.Map{"csrfToken": entry.csrf})
}
func (s *server) logout(c fiber.Ctx) error {
	s.sessions.remove(c)
	s.quizzes.forget(sessionFrom(c).csrf)
	return c.SendStatus(fiber.StatusNoContent)
}
