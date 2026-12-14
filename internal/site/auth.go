package site

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v3"
	"golang.org/x/crypto/argon2"
	"ivankhm.com/kuruma-tutor/internal/domain"
)

const cookieName = "kt_session"
const sessionTTL = 8 * time.Hour

type session struct {
	csrf    string
	expires time.Time
}
type sessions struct {
	secret     string
	secure     bool
	name, path string
	ttl        time.Duration
	mu         sync.Mutex
	entries    map[[32]byte]session
}

func newSessions(cfg Config, name, path string, ttl time.Duration) *sessions {
	return &sessions{secret: cfg.SessionSecret, secure: cfg.Environment == "production", name: name, path: path, ttl: ttl, entries: make(map[[32]byte]session)}
}
func (s *sessions) key(raw string) [32]byte {
	mac := hmac.New(sha256.New, []byte(s.secret))
	mac.Write([]byte(raw))
	var key [32]byte
	mac.Sum(key[:0])
	return key
}
func (s *sessions) issue(c fiber.Ctx) (session, bool) {
	raw := domain.RandomToken(32)
	key := s.key(raw)
	now := time.Now()
	entry := session{domain.RandomToken(32), now.Add(s.ttl)}
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, value := range s.entries {
		if !now.Before(value.expires) {
			delete(s.entries, id)
		}
	}
	delete(s.entries, s.key(c.Cookies(s.name)))
	if len(s.entries) >= 256 {
		return session{}, false
	}
	s.entries[key] = entry
	c.Cookie(&fiber.Cookie{Name: s.name, Value: raw, Path: s.path, Expires: entry.expires, MaxAge: int(s.ttl.Seconds()), HTTPOnly: true, Secure: s.secure, SameSite: "Strict"})
	return entry, true
}
func (s *sessions) find(c fiber.Ctx) (session, bool) {
	raw := c.Cookies(s.name)
	if len(raw) != 64 {
		return session{}, false
	}
	key := s.key(raw)
	s.mu.Lock()
	defer s.mu.Unlock()
	value, ok := s.entries[key]
	if ok && !time.Now().Before(value.expires) {
		delete(s.entries, key)
		return session{}, false
	}
	return value, ok
}
func (s *sessions) remove(c fiber.Ctx) {
	key := s.key(c.Cookies(s.name))
	s.mu.Lock()
	delete(s.entries, key)
	s.mu.Unlock()
	c.Cookie(&fiber.Cookie{Name: s.name, Value: "", Path: s.path, MaxAge: -1, Expires: time.Unix(1, 0), HTTPOnly: true, Secure: s.secure, SameSite: "Strict"})
}

type passwordCheck struct{ salt, hash []byte }

const argonParams = "$argon2id$v=19$m=65536,t=3,p=2$"

func passwordDigest(value string, salt []byte) []byte {
	return argon2.IDKey([]byte(value), salt, 3, 65536, 2, 32)
}
func HashPassword(value string) (string, error) {
	if len(value) < 12 || len(value) > 256 {
		return "", errors.New("password requires 12–256 bytes")
	}
	salt := []byte(domain.RandomToken(16))
	return fmt.Sprintf("%s%s$%s", argonParams, base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(passwordDigest(value, salt))), nil
}
func passwordVerifier(cfg Config) (passwordCheck, error) {
	if cfg.AdminHash == "" {
		salt := []byte(domain.RandomToken(16))
		return passwordCheck{salt, passwordDigest(cfg.AdminPassword, salt)}, nil
	}
	data, ok := strings.CutPrefix(cfg.AdminHash, argonParams)
	saltText, hashText, ok2 := strings.Cut(data, "$")
	salt, e1 := base64.RawStdEncoding.DecodeString(saltText)
	hash, e2 := base64.RawStdEncoding.DecodeString(hashText)
	if !ok || !ok2 || e1 != nil || e2 != nil || len(salt) < 16 || len(salt) > 64 || len(hash) != 32 {
		return passwordCheck{}, errors.New("invalid ADMIN_PASSWORD_HASH; use the hash-password command")
	}
	return passwordCheck{salt, hash}, nil
}
func (p passwordCheck) matches(value string) bool {
	return len(value) <= 256 && subtle.ConstantTimeCompare(p.hash, passwordDigest(value, p.salt)) == 1
}

type bucket struct {
	count int
	reset time.Time
}
type limits struct {
	mu        sync.Mutex
	buckets   map[string]bucket
	nextSweep time.Time
}

func newLimits() *limits { return &limits{buckets: make(map[string]bucket)} }
func (l *limits) allow(key string, max int, period time.Duration) (bool, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if now.After(l.nextSweep) {
		for id, b := range l.buckets {
			if !now.Before(b.reset) {
				delete(l.buckets, id)
			}
		}
		l.nextSweep = now.Add(30 * time.Second)
	}
	b, found := l.buckets[key]
	if !found && len(l.buckets) >= 8192 {
		return false, 30
	}
	if !now.Before(b.reset) {
		b = bucket{reset: now.Add(period)}
	}
	if b.count >= max {
		return false, maxInt(1, int(time.Until(b.reset).Seconds()+1))
	}
	b.count++
	l.buckets[key] = b
	return true, 0
}
func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
