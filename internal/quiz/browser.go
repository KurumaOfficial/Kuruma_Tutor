package quiz

import (
	"context"
	"errors"
	"math"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/chromedp/cdproto/browser"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/fetch"
	"github.com/chromedp/cdproto/input"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
)

var errPage = errors.New("quiz page unavailable")

// Only the quiz may be a top-level destination. Fonts and images are loaded by
// the browser, never fetched from a model-provided URL by the application.
func quizPage(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host == "naurok.com.ua" && u.User == nil && strings.HasPrefix(u.Path, "/test/")
}

func allowResource(raw string, kind network.ResourceType) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	switch u.Host {
	case "challenges.cloudflare.com", "hagen.challenges.cloudflare.com":
		return true
	case "fonts.googleapis.com", "fonts.gstatic.com", "www.gstatic.com":
		return kind != network.ResourceTypeDocument
	}
	if kind == network.ResourceTypeDocument {
		return quizPage(raw)
	}
	return u.Host == "naurok.com.ua" || strings.HasSuffix(u.Host, ".naurok.com.ua")
}

type browserTab struct{ ctx context.Context }

func launch(ctx context.Context, chrome string) (browserTab, func(), error) {
	home, err := os.MkdirTemp("", "kuruma-quiz-")
	if err != nil {
		return browserTab{}, nil, err
	}
	env := []string{"HOME=" + home, "PATH=" + os.Getenv("PATH"), "LANG=C.UTF-8"}
	for _, k := range []string{"TEMP", "TMP", "LOCALAPPDATA", "USERPROFILE", "SYSTEMROOT", "WINDIR"} {
		if v := os.Getenv(k); v != "" {
			env = append(env, k+"="+v)
		}
	}
	opts := append(chromedp.DefaultExecAllocatorOptions[:], chromedp.NoInheritEnv, chromedp.Env(env...),
		chromedp.Flag("no-sandbox", false), chromedp.Flag("disable-popup-blocking", false),
		chromedp.Flag("lang", "uk-UA"), chromedp.StartTimeout(12*time.Second))
	if chrome != "" {
		opts = append(opts, chromedp.ExecPath(chrome))
	}
	alloc, release := chromedp.NewExecAllocator(ctx, opts...)
	tab, stop := chromedp.NewContext(alloc, chromedp.WithErrorf(func(string, ...any) {}))
	cleanup := func() { stop(); release(); _ = os.RemoveAll(home) }
	if err := chromedp.Do(tab, chromedp.EmulateViewport(width, height)); err != nil {
		cleanup()
		return browserTab{}, nil, err
	}
	if _, err := chromedp.CallBrowser(tab, browser.SetDownloadBehavior, browser.SetDownloadBehaviorParams{Behavior: browser.SetDownloadBehaviorBehaviorDeny}); err != nil {
		cleanup()
		return browserTab{}, nil, err
	}
	return browserTab{tab}, cleanup, nil
}

func (t browserTab) navigate(link string, handle func(*fetch.EventRequestPaused)) error {
	if err := chromedp.Listen(t.ctx, func(ev any) {
		if req, ok := ev.(*fetch.EventRequestPaused); ok {
			go handle(req)
		}
	}); err != nil {
		return err
	}
	if _, err := chromedp.Call(t.ctx, fetch.Enable, fetch.EnableParams{}); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(t.ctx, 25*time.Second)
	defer cancel()
	return chromedp.Do(ctx, chromedp.Navigate(link))
}

func openBrowser(ctx context.Context, chrome, link string) (browserTab, func(), error) {
	if !joinLink.MatchString(link) {
		return browserTab{}, nil, errPage
	}
	tab, cleanup, err := launch(ctx, chrome)
	if err != nil {
		return browserTab{}, nil, err
	}
	err = tab.navigate(link, func(req *fetch.EventRequestPaused) {
		if allowResource(req.Request.URL, req.ResourceType) {
			_, _ = chromedp.Call(tab.ctx, fetch.ContinueRequest, fetch.ContinueRequestParams{RequestID: req.RequestID})
		} else {
			_, _ = chromedp.Call(tab.ctx, fetch.FailRequest, fetch.FailRequestParams{RequestID: req.RequestID, ErrorReason: network.ErrorReasonBlockedByClient})
		}
	})
	if err != nil {
		cleanup()
		return browserTab{}, nil, err
	}
	return tab, cleanup, nil
}

func onQuiz(ctx context.Context) bool {
	h, err := chromedp.Run(ctx, chromedp.NavigationEntries())
	return err == nil && h.CurrentIndex >= 0 && h.CurrentIndex < int64(len(h.Entries)) && quizPage(h.Entries[h.CurrentIndex].URL)
}

func (t browserTab) capture() ([]byte, error) {
	return t.screenshot(nil, 88)
}

// Capture the summary below the fold as well. Bound the bitmap for quizzes
// with long answer reviews. Layout metrics supply dimensions only.
func (t browserTab) finalFrame() ([]byte, error) {
	ctx, cancel := context.WithTimeout(t.ctx, 4*time.Second)
	defer cancel()
	metrics, err := chromedp.Call(ctx, page.GetLayoutMetrics, cdp.Empty{})
	if err == nil && metrics.CSSContentSize != nil && metrics.CSSContentSize.Height > height {
		clip := &page.Viewport{Width: width, Height: min(math.Ceil(metrics.CSSContentSize.Height), 3*height), Scale: 1}
		if viewport := metrics.CSSLayoutViewport; viewport != nil {
			clip.Y = max(0, float64(viewport.PageY)+height-clip.Height)
		}
		if frame, err := t.screenshot(clip, 93); err == nil {
			return frame, nil
		}
	}
	return t.screenshot(nil, 93)
}

func (t browserTab) screenshot(clip *page.Viewport, quality int64) ([]byte, error) {
	ctx, cancel := context.WithTimeout(t.ctx, 6*time.Second)
	defer cancel()
	if !onQuiz(ctx) {
		return nil, errPage
	}
	full := clip != nil
	shot, err := chromedp.Call(ctx, page.CaptureScreenshot, page.CaptureScreenshotParams{
		Format: page.CaptureScreenshotFormatJpeg, Quality: &quality, Clip: clip, CaptureBeyondViewport: &full,
	})
	if err != nil || len(shot.Data) == 0 || len(shot.Data) > 3<<20 || !onQuiz(ctx) {
		return nil, errPage
	}
	return shot.Data, nil
}

func (t browserTab) apply(s Step, name string) error {
	ctx, cancel := context.WithTimeout(t.ctx, 6*time.Second)
	defer cancel()
	if !s.valid() || !onQuiz(ctx) {
		return errPage
	}
	switch s.Action {
	case "up", "down":
		delta := float64(height) * 0.65
		if s.Action == "up" {
			delta = -delta
		}
		_, err := chromedp.Call(ctx, input.DispatchMouseEvent, input.DispatchMouseEventParams{Type: input.DispatchMouseEventTypeMouseWheel, X: width / 2, Y: height / 2, DeltaY: delta})
		return err
	case "drag":
		return chromedp.Do(ctx, chromedp.DragAndDropXY(float64(*s.X), float64(*s.Y), float64(*s.ToX), float64(*s.ToY)))
	case "answer", "next", "finish", "join", "name", "type":
		if err := chromedp.Do(ctx, chromedp.MouseClickXY(float64(*s.X), float64(*s.Y))); err != nil {
			return err
		}
		if s.Action == "name" || s.Action == "type" {
			if !onQuiz(ctx) {
				return errPage
			}
			if s.Action == "name" {
				s.Text = name
			}
			_, err := chromedp.Call(ctx, input.InsertText, input.InsertTextParams{Text: s.Text})
			return err
		}
		return nil
	}
	return errPage
}
