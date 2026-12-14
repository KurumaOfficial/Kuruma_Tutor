// Package quiz drives a fresh browser using only rendered screenshots and pointer input.
package quiz

import (
	"bytes"
	"context"
	"errors"
	"image/jpeg"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	width    = 1280
	height   = 900
	maxSteps = 96
)

var (
	joinLink = regexp.MustCompile(`^https://naurok\.com\.ua/test/join/?\?gamecode=([0-9]{6,9})$`)
	fullName = regexp.MustCompile(`^[\p{L}][\p{L}\p{M}.'’ʼ-]*( [\p{L}][\p{L}\p{M}.'’ʼ-]*)*$`)
)

type Input struct {
	URL  string `json:"url"`
	Name string `json:"name"`
	Lang string `json:"lang"`
}

func (in *Input) Normalize() bool {
	code := joinLink.FindStringSubmatch(strings.TrimSpace(in.URL))
	in.Name = strings.Join(strings.Fields(in.Name), " ")
	length := utf8.RuneCountInString(in.Name)
	if code == nil || !fullName.MatchString(in.Name) || length < 2 || length > 80 || languages[in.Lang] == "" {
		return false
	}
	in.URL = "https://naurok.com.ua/test/join?gamecode=" + code[1]
	return true
}

type Step struct {
	Action string `json:"action"`
	X      *int   `json:"x,omitempty"`
	Y      *int   `json:"y,omitempty"`
	ToX    *int   `json:"toX,omitempty"`
	ToY    *int   `json:"toY,omitempty"`
	Text   string `json:"text,omitempty"`
	Note   string `json:"note,omitempty"`
}

func point(x, y *int) bool {
	return x != nil && y != nil && *x >= 0 && *y >= 0 && *x < width && *y < height
}

func (s Step) valid() bool {
	if utf8.RuneCountInString(s.Note) > 240 || strings.ContainsAny(s.Text+s.Note, "\r\n\x00\t") {
		return false
	}
	if s.Action != "type" && s.Text != "" {
		return false
	}
	switch s.Action {
	case "wait", "blocked", "up", "down":
		return true
	case "done":
		return strings.TrimSpace(s.Note) != ""
	case "name", "join", "answer", "next", "finish":
		return point(s.X, s.Y)
	case "type":
		return point(s.X, s.Y) && strings.TrimSpace(s.Text) != "" && utf8.RuneCountInString(s.Text) <= 300
	case "drag":
		return point(s.X, s.Y) && point(s.ToX, s.ToY)
	}
	return false
}

type Progress struct {
	Step   int     `json:"step"`
	Action string  `json:"action"`
	Note   string  `json:"note"`
	Frame  []byte  `json:"-"`
	Result *Result `json:"result,omitempty"`
}

type screen interface {
	capture() ([]byte, error)
	finalFrame() ([]byte, error)
	apply(Step, string) error
}
type decide func(context.Context, []byte, string, []Step) (Step, error)
type summarize func(context.Context, []byte) *Result
type Runner func(context.Context, Input, func(Progress)) string

func New(key, chrome string) Runner {
	model := newModel(key)
	return func(ctx context.Context, in Input, report func(Progress)) string {
		if !in.Normalize() {
			return "invalid"
		}
		tab, closeBrowser, err := openBrowser(ctx, chrome, in.URL)
		if err != nil {
			return "browser"
		}
		defer closeBrowser()
		return play(ctx, tab, in, model.choose, model.summarize, report, 1150*time.Millisecond)
	}
}

// Compare sampled pixels rather than encoded bytes. A ticking timer, caret or
// animation in one corner should not invalidate a decision on a timed question.
func changed(a, b []byte) bool {
	if bytes.Equal(a, b) {
		return false
	}
	first, err := jpeg.Decode(bytes.NewReader(a))
	if err != nil {
		return true
	}
	second, err := jpeg.Decode(bytes.NewReader(b))
	if err != nil || first.Bounds() != second.Bounds() {
		return true
	}
	diff, total := 0, 0
	for y := 4; y < first.Bounds().Dy(); y += 8 {
		for x := 4; x < first.Bounds().Dx(); x += 8 {
			r, g, b, _ := first.At(x, y).RGBA()
			r2, g2, b2, _ := second.At(x, y).RGBA()
			if max(r, r2)-min(r, r2)+max(g, g2)-min(g, g2)+max(b, b2)-min(b, b2) > 90*257 {
				diff++
			}
			total++
		}
	}
	return diff*100 > total
}

func play(ctx context.Context, tab screen, in Input, choose decide, readResult summarize, report func(Progress), delay time.Duration) string {
	var history []Step
	var lastFrame []byte
	var lastStep Step
	var named, joined bool
	waits, repeated := 0, 0
	for n := 1; n <= maxSteps; n++ {
		select {
		case <-ctx.Done():
			return "stopped"
		case <-time.After(delay):
		}
		frame, err := tab.capture()
		if err != nil {
			return "browser"
		}
		progress := Progress{Step: n, Action: "reading", Frame: frame}
		report(progress)
		step, err := choose(ctx, frame, in.Lang, history)
		if errors.Is(err, errAccess) {
			return "access"
		}
		if err != nil || !step.valid() {
			return "model"
		}
		if ctx.Err() != nil {
			return "stopped"
		}
		progress.Action, progress.Note = step.Action, step.Note
		if step.Action == "blocked" {
			report(progress)
			return "blocked"
		}
		if step.Action == "wait" {
			waits++
			if waits > 8 {
				return "stalled"
			}
			report(progress)
			continue
		}
		waits = 0
		if step.Action == "done" {
			if !joined {
				return "blocked"
			}
			// Wait for animated totals to settle, then use this exact image for
			// both transcription and download. Keep the recognized frame on failure.
			progress.Action, progress.Note = "summary", ""
			report(progress)
			select {
			case <-ctx.Done():
				return "stopped"
			case <-time.After(delay):
			}
			if final, err := tab.finalFrame(); err == nil && len(final) > 0 {
				progress.Frame = final
			}
			if readResult != nil && n < maxSteps && ctx.Err() == nil {
				progress.Result = readResult(ctx, progress.Frame)
			}
			if ctx.Err() != nil {
				return "stopped"
			}
			progress.Action, progress.Note = "done", step.Note
			report(progress)
			return "done"
		}
		// A late answer for the previous screen must never click the next one.
		current, err := tab.capture()
		if err != nil {
			return "browser"
		}
		if changed(frame, current) {
			repeated++
			if repeated >= 4 {
				return "stalled"
			}
			continue
		}
		if samePoint(lastStep, step) && len(lastFrame) > 0 && !changed(frame, lastFrame) {
			repeated++
			if repeated >= 2 {
				return "stalled"
			}
		} else {
			repeated = 0
		}
		switch step.Action {
		case "name":
			if named {
				return "stalled"
			}
			named = true
		case "join":
			if !named || joined {
				return "stalled"
			}
			joined = true
		default:
			if !joined {
				return "blocked"
			}
		}
		if ctx.Err() != nil {
			return "stopped"
		}
		if err := tab.apply(step, in.Name); err != nil {
			return "browser"
		}
		report(progress)
		lastStep, lastFrame = step, frame
		history = append(history, step)
		if len(history) > 7 {
			// Retain the entry actions along with the last five quiz steps.
			history = append(history[:2], history[3:]...)
		}
	}
	return "limit"
}

func samePoint(a, b Step) bool {
	if a.X == nil || b.X == nil || a.Y == nil || b.Y == nil {
		return a.Action == b.Action
	}
	dx, dy := *a.X-*b.X, *a.Y-*b.Y
	return dx*dx+dy*dy < 12*12
}
