package site

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"fmt"
	"html"
	"io/fs"
	"mime"
	"path"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v3"
)

//go:embed all:bundle branding/*.svg
var bundle embed.FS

type fileAsset struct {
	raw, zipped          []byte
	mime, tag, zippedTag string
}
type assets struct {
	home, signIn, console, tests fileAsset
	logo, darkLogo, favicon      fileAsset
	public, login, admin, quiz   map[string]fileAsset
}

func digest(p []byte) string {
	sum := sha256.Sum256(p)
	return fmt.Sprintf("\"%x\"", sum[:12])
}
func newAsset(name string, p []byte) fileAsset {
	ext := path.Ext(name)
	f := fileAsset{raw: p, mime: mime.TypeByExtension(ext), tag: digest(p)}
	if ext == ".woff2" {
		f.mime = "font/woff2"
	}
	if f.mime == "" {
		f.mime = "application/octet-stream"
	}
	if len(p) >= 256 && (strings.HasSuffix(name, ".js") || strings.HasSuffix(name, ".css") || strings.HasSuffix(name, ".html")) {
		var b bytes.Buffer
		writer, _ := gzip.NewWriterLevel(&b, gzip.BestCompression)
		_, _ = writer.Write(p)
		_ = writer.Close()
		f.zipped = b.Bytes()
		f.zippedTag = digest(f.zipped)
	}
	return f
}
func CheckBundle() error {
	for _, dir := range []string{"public", "login", "admin", "quiz"} {
		if _, err := fs.Stat(bundle, "bundle/"+dir+"/index.html"); err != nil {
			return fmt.Errorf("frontend bundle missing; run npm ci and npm run build before go build")
		}
	}
	return nil
}

func loadAssets(contactEmail string, customProjectsEnabled bool) (*assets, error) {
	var result assets
	for name, asset := range map[string]*fileAsset{"kuruma-logo.svg": &result.logo, "kuruma-icon.svg": &result.favicon} {
		data, err := bundle.ReadFile("branding/" + name)
		if err != nil {
			return nil, err
		}
		*asset = newAsset(name, data)
	}
	darkLogo := bytes.ReplaceAll(result.logo.raw, []byte(`fill="#202737"`), []byte(`fill="#eff3fc"`))
	result.darkLogo = newAsset("kuruma-logo-dark.svg", darkLogo)
	for _, site := range []struct {
		dir    string
		page   *fileAsset
		assets *map[string]fileAsset
	}{
		{"public", &result.home, &result.public}, {"login", &result.signIn, &result.login}, {"admin", &result.console, &result.admin},
		{"quiz", &result.tests, &result.quiz},
	} {
		prefix := "bundle/" + site.dir
		data, err := bundle.ReadFile(prefix + "/index.html")
		if err != nil {
			// API-only tests can run without the frontend compilation step.
			continue
		}
		if site.dir == "public" {
			title := "KURUMA — Уроки програмування з нуля"
			description := "Індивідуальні уроки програмування з нуля для дітей та дорослих, онлайн або очно."
			if customProjectsEnabled {
				title = "KURUMA — Розробка на замовлення та уроки програмування"
				description = "Розробка сайтів і Telegram-ботів, автоматизація на замовлення та індивідуальні уроки програмування з нуля."
			}
			data = []byte(strings.NewReplacer(
				"KT_CONTACT_PLACEHOLDER", html.EscapeString(contactEmail),
				"KT_CUSTOM_PROJECTS_ENABLED", strconv.FormatBool(customProjectsEnabled),
				"KT_PUBLIC_TITLE", title,
				"KT_PUBLIC_DESCRIPTION", description,
			).Replace(string(data)))
		}
		*site.page = newAsset("index.html", data)
		*site.assets = make(map[string]fileAsset)
		files, err := fs.ReadDir(bundle, prefix+"/files")
		if err != nil {
			return nil, err
		}
		for _, entry := range files {
			if entry.IsDir() {
				continue
			}
			p, err := bundle.ReadFile(prefix + "/files/" + entry.Name())
			if err != nil {
				return nil, err
			}
			(*site.assets)[entry.Name()] = newAsset(entry.Name(), p)
		}
	}
	return &result, nil
}
func (a fileAsset) send(c fiber.Ctx, cache string) error {
	if len(a.raw) == 0 {
		return fail(c, 503, "assets_unavailable", "Файлы сайта недоступны.")
	}
	c.Set(fiber.HeaderContentType, a.mime)
	c.Set(fiber.HeaderCacheControl, cache)
	contents, tag := a.raw, a.tag
	if len(a.zipped) > 0 {
		c.Vary(fiber.HeaderAcceptEncoding)
		if c.Request().Header.HasAcceptEncoding("gzip") {
			c.Set(fiber.HeaderContentEncoding, "gzip")
			contents, tag = a.zipped, a.zippedTag
		}
	}
	if cache != "no-store" {
		c.Set(fiber.HeaderETag, tag)
		for match := range strings.SplitSeq(c.Get("If-None-Match"), ",") {
			weak := strings.TrimPrefix(strings.TrimSpace(match), "W/")
			if weak == tag || weak == "*" {
				return c.SendStatus(fiber.StatusNotModified)
			}
		}
	}
	return c.Send(contents)
}
func (s *server) asset(files map[string]fileAsset) fiber.Handler {
	return func(c fiber.Ctx) error {
		f, ok := files[c.Params("name")]
		if !ok {
			return fiber.ErrNotFound
		}
		return f.send(c, "public, max-age=31536000, immutable")
	}
}
func (s *server) privateAsset(c fiber.Ctx) error {
	if _, ok := s.sessions.find(c); !ok {
		return fiber.ErrNotFound
	}
	f, ok := s.web.admin[c.Params("name")]
	if !ok {
		return fiber.ErrNotFound
	}
	return f.send(c, "no-store")
}
func (s *server) home(c fiber.Ctx) error {
	return s.web.home.send(c, "public, max-age=60, must-revalidate")
}
func (s *server) adminPage(c fiber.Ctx) error {
	c.Set("X-Robots-Tag", "noindex, nofollow")
	if _, ok := s.sessions.find(c); ok {
		return s.web.console.send(c, "no-store")
	}
	return s.web.signIn.send(c, "no-store")
}
func (s *server) quizPage(c fiber.Ctx) error {
	c.Set("X-Robots-Tag", "noindex, nofollow, noarchive")
	if !s.cfg.QuizDirectEnabled {
		if _, ok := s.sessions.find(c); !ok {
			return s.web.signIn.send(c, "no-store")
		}
	}
	return s.web.tests.send(c, "no-store")
}
func (s *server) quizAsset(c fiber.Ctx) error {
	if !s.cfg.QuizDirectEnabled {
		if _, ok := s.sessions.find(c); !ok {
			return fiber.ErrNotFound
		}
	}
	f, ok := s.web.quiz[c.Params("name")]
	if !ok {
		return fiber.ErrNotFound
	}
	return f.send(c, "no-store")
}
func (s *server) brandLogo(c fiber.Ctx) error {
	return s.web.logo.send(c, "public, max-age=86400")
}
func (s *server) brandLogoDark(c fiber.Ctx) error {
	return s.web.darkLogo.send(c, "public, max-age=86400")
}
func (s *server) favicon(c fiber.Ctx) error {
	return s.web.favicon.send(c, "public, max-age=86400")
}
