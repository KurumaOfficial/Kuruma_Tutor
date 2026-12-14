package site

import (
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/mail"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"ivankhm.com/kuruma-tutor/internal/notify"
	"ivankhm.com/kuruma-tutor/internal/quiz"
)

type Config struct {
	Environment, Address, Origin, SheetID                  string
	AdminPassword, AdminHash, SessionSecret, BookingSecret string
	ContactEmail                                           string
	Memory, Demo, TrustLocalProxy                          bool
	CustomProjectsEnabled                                  bool
	QuizDirectEnabled                                      bool
	Now                                                    func() time.Time
	Delivery                                               notify.Delivery
	Quiz                                                   quiz.Runner
}

func ConfigFromEnv() (Config, error) {
	var c Config
	c.Environment = os.Getenv("APP_ENV")
	if c.Environment == "" {
		c.Environment = "development"
	}
	if c.Environment != "development" && c.Environment != "benchmark" && c.Environment != "production" {
		return c, errors.New("invalid APP_ENV")
	}
	prod := c.Environment == "production"
	c.Memory = os.Getenv("STORE_DRIVER") == "memory"
	if value := os.Getenv("STORE_DRIVER"); value != "" && value != "memory" && value != "sheets" {
		return c, errors.New("invalid STORE_DRIVER")
	}
	c.Demo = os.Getenv("DEMO_MODE") == "1"
	c.TrustLocalProxy = os.Getenv("TRUST_LOCAL_PROXY") == "1"
	switch os.Getenv("QUIZ_DIRECT_ENABLED") {
	case "1":
		c.QuizDirectEnabled = true
	case "", "0":
	default:
		return c, errors.New("QUIZ_DIRECT_ENABLED must be 0 or 1")
	}
	switch os.Getenv("CUSTOM_PROJECTS_ENABLED") {
	case "1":
		c.CustomProjectsEnabled = true
	case "", "0":
	default:
		return c, errors.New("CUSTOM_PROJECTS_ENABLED must be 0 or 1")
	}
	c.AdminPassword = os.Getenv("ADMIN_PASSWORD")
	c.AdminHash = os.Getenv("ADMIN_PASSWORD_HASH")
	c.SessionSecret = os.Getenv("SESSION_SECRET")
	c.BookingSecret = os.Getenv("BOOKING_SECRET")
	c.SheetID = os.Getenv("GOOGLE_SPREADSHEET_ID")
	c.ContactEmail = os.Getenv("CONTACT_EMAIL")
	if c.ContactEmail != "" {
		address, e := mail.ParseAddress(c.ContactEmail)
		if e != nil || address.Address != c.ContactEmail {
			return c, errors.New("invalid CONTACT_EMAIL")
		}
	}
	c.Now = time.Now
	if fixed := os.Getenv("BENCHMARK_NOW"); fixed != "" {
		if c.Environment != "benchmark" {
			return c, errors.New("BENCHMARK_NOW is benchmark-only")
		}
		now, err := time.Parse(time.RFC3339, fixed)
		if err != nil {
			return c, errors.New("invalid BENCHMARK_NOW")
		}
		c.Now = func() time.Time { return now }
	}
	if c.Demo && (c.Environment != "benchmark" || !c.Memory) {
		return c, errors.New("DEMO_MODE requires benchmark memory storage")
	}
	if prod && (c.Memory || c.Demo || c.AdminPassword != "") {
		return c, errors.New("test settings forbidden in production")
	}
	if c.AdminHash != "" && c.AdminPassword != "" {
		return c, errors.New("configure only ADMIN_PASSWORD_HASH")
	}
	if c.AdminHash == "" && (prod || len(c.AdminPassword) < 10) {
		return c, errors.New("configure ADMIN_PASSWORD_HASH, or ADMIN_PASSWORD of at least 10 characters in test")
	}
	if prod {
		for _, item := range []struct{ key, value string }{{"SESSION_SECRET", c.SessionSecret}, {"BOOKING_SECRET", c.BookingSecret}} {
			decoded, e := base64.RawURLEncoding.DecodeString(item.value)
			if e != nil || len(decoded) < 32 {
				return c, fmt.Errorf("%s requires 32 or more random bytes in base64url without padding", item.key)
			}
		}
		if c.BookingSecret == c.SessionSecret {
			return c, errors.New("use distinct session and booking secrets")
		}
	}
	if c.SessionSecret == "" {
		return c, errors.New("SESSION_SECRET is required")
	}
	if c.BookingSecret == "" {
		c.BookingSecret = c.SessionSecret
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	n, e := strconv.Atoi(port)
	if e != nil || n < 1 || n > 65535 {
		return c, errors.New("invalid PORT")
	}
	bind := os.Getenv("BIND_HOST")
	if bind == "" {
		bind = "127.0.0.1"
	}
	if prod && bind != "127.0.0.1" && bind != "::1" {
		return c, errors.New("production must bind loopback behind the TLS reverse proxy")
	}
	c.Address = net.JoinHostPort(bind, port)
	c.Origin = os.Getenv("APP_ORIGIN")
	if c.Origin == "" {
		if prod {
			c.Origin = "https://ivankhm.com"
		} else {
			c.Origin = "http://" + c.Address
		}
	}
	origin, err := url.Parse(c.Origin)
	if err != nil || origin.Host == "" || origin.User != nil || origin.RawQuery != "" || origin.ForceQuery || origin.Fragment != "" || origin.Path != "" || (origin.Scheme != "https" && (prod || origin.Scheme != "http")) {
		return c, errors.New("invalid APP_ORIGIN")
	}
	c.Delivery.BaseURL = c.Origin
	resendKey, resendFrom := os.Getenv("RESEND_API_KEY"), os.Getenv("RESEND_FROM")
	if resendKey != "" || resendFrom != "" {
		_, mailErr := mail.ParseAddress(resendFrom)
		if !strings.HasPrefix(resendKey, "re_") || len(resendKey) <= 3 || strings.ContainsAny(resendKey, " \t\r\n") || mailErr != nil || strings.ContainsAny(resendFrom, "\r\n") {
			return c, errors.New("configure both RESEND_API_KEY and a valid RESEND_FROM")
		}
		c.Delivery.Resend = notify.NewResend(resendKey, resendFrom)
	} else {
		smtp := notify.SMTP{Address: os.Getenv("SMTP_ADDR"), Mode: os.Getenv("SMTP_TLS"), Username: os.Getenv("SMTP_USER"), Password: os.Getenv("SMTP_PASSWORD"), From: os.Getenv("SMTP_FROM")}
		if smtp.Address != "" {
			_, port, addrErr := net.SplitHostPort(smtp.Address)
			_, mailErr := mail.ParseAddress(smtp.From)
			if addrErr != nil || port == "" || mailErr != nil || strings.ContainsAny(smtp.From, "\r\n") || (smtp.Mode != "tls" && smtp.Mode != "starttls") || (smtp.Username == "") != (smtp.Password == "") {
				return c, errors.New("invalid SMTP settings")
			}
			c.Delivery.SMTP = smtp
		}
	}
	token, chat := os.Getenv("TELEGRAM_BOT_TOKEN"), os.Getenv("TELEGRAM_CHAT_ID")
	if (token == "") != (chat == "") || (token != "" && !ValidTelegramToken(token)) {
		return c, errors.New("configure both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID")
	}
	if chat != "" {
		if id, err := strconv.ParseInt(chat, 10, 64); err != nil || id == 0 {
			return c, errors.New("invalid TELEGRAM_CHAT_ID")
		}
	}
	if c.Environment == "benchmark" && (c.Delivery.Enabled("email_confirmation") || token != "") {
		return c, errors.New("external delivery disabled in benchmark")
	}
	c.Delivery.Telegram = notify.NewTelegram(token, chat)
	if c.Environment != "benchmark" {
		c.Quiz, err = quizFromEnv()
		if err != nil {
			return c, err
		}
	}
	return c, nil
}

var deepSeekKey = regexp.MustCompile(`^sk-[A-Za-z0-9_-]{16,200}$`)

func quizFromEnv() (quiz.Runner, error) {
	key, path := os.Getenv("DEEPSEEK_API_KEY"), os.Getenv("DEEPSEEK_API_KEY_FILE")
	if path != "" {
		if key != "" {
			return nil, errors.New("configure only one DeepSeek key source")
		}
		file, err := os.Open(path)
		if err != nil {
			return nil, errors.New("cannot open DEEPSEEK_API_KEY_FILE")
		}
		defer file.Close()
		value, err := io.ReadAll(io.LimitReader(file, 512))
		if err != nil || len(value) == 512 {
			return nil, errors.New("cannot read DEEPSEEK_API_KEY_FILE")
		}
		key = strings.TrimSpace(string(value))
	} else if key == "" {
		return nil, nil
	}
	if !deepSeekKey.MatchString(key) {
		return nil, errors.New("invalid DeepSeek key format")
	}
	return quiz.New(key, os.Getenv("QUIZ_CHROME_PATH")), nil
}

var botTokenPattern = regexp.MustCompile(`^[0-9]{6,16}:[a-zA-Z0-9_-]{25,100}$`)

func ValidTelegramToken(token string) bool { return botTokenPattern.MatchString(token) }
