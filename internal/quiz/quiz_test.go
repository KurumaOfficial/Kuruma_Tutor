package quiz

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/cdproto/fetch"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/chromedp"
)

const exampleLink = "https://naurok.com.ua/test/join?gamecode=0123456"

func TestEntryControlsStayDistinct(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.Draw(img, img.Bounds(), image.White, image.Point{}, draw.Src)
	fill := func(rect image.Rectangle, c color.RGBA) {
		draw.Draw(img, rect, image.NewUniform(c), image.Point{}, draw.Src)
	}
	field := image.Rect(434, 437, 846, 483)
	button := image.Rect(434, 499, 846, 555)
	fill(field, color.RGBA{225, 230, 233, 255})
	fill(field.Inset(2), color.RGBA{244, 246, 249, 255})
	fill(button, color.RGBA{255, 169, 0, 255})
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 88}); err != nil {
		t.Fatal(err)
	}
	x, y := 640, 502
	for action, want := range map[string]image.Rectangle{"name": field, "join": button} {
		px, py, ok := entryCenter(buf.Bytes(), Step{Action: action, X: &x, Y: &y})
		if !ok || !image.Pt(px, py).In(want.Inset(10)) {
			t.Errorf("%s: point %d,%d outside %v", action, px, py, want)
		}
	}
}

func TestQuizInputs(t *testing.T) {
	in := Input{exampleLink, "  Ковальчук-Сірко   Мар’яна  ", "uk"}
	if !in.Normalize() || in.Name != "Ковальчук-Сірко Мар’яна" || in.URL != exampleLink {
		t.Fatal(in)
	}
	for _, link := range []string{"https://example.org/test/join?gamecode=1234567", exampleLink + "&another=value", exampleLink + "#extra", "http://naurok.com.ua/test/join?gamecode=1234567", "https://naurok.com.ua/test/join?gamecode=abc"} {
		bad := in
		bad.URL = link
		if bad.Normalize() {
			t.Fatal(link)
		}
	}
	short := Input{exampleLink, "Олена", "uk"}
	if !short.Normalize() {
		t.Fatal("single participant name rejected")
	}
	for _, name := range []string{"", "A", "A 23", "First " + strings.Repeat("я", 75)} {
		bad := in
		bad.Name = name
		if bad.Normalize() {
			t.Fatal(name)
		}
	}
	if !allowResource(exampleLink, network.ResourceTypeDocument) || allowResource("https://naurok.com.ua/profile", network.ResourceTypeDocument) || allowResource("https://example.org/quiz.png", network.ResourceTypeImage) {
		t.Fatal("unexpected browser destination")
	}
}

type testTransport func(*http.Request) (*http.Response, error)

func (fn testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestVisionContract(t *testing.T) {
	const key = "test-only-header-value"
	frame := []byte("sample screen")
	model := newModel(key)
	for _, tc := range []struct {
		content string
		code    int
		want    error
	}{
		{`{"action":"name","x":400,"y":152}`, 200, nil},
		{`{"action":"type","x":1,"y":2,"text":"42"}`, 200, nil},
		{`{"action":"answer","x":1280,"y":30}`, 200, errModel},
		{`{"action":"join","y":30}`, 200, errModel},
		{`{"action":"next","x":5,"y":7,"url":"other"}`, 200, errModel},
		{`{"action":"done"}`, 200, errModel},
		{`{"action":"drag","x":0,"y":0,"toX":100,"toY":-1}`, 200, errModel},
		{`{"action":"wait"}{}`, 200, errModel},
		{`{"action":"unknown"}`, 200, errModel},
		{"", 402, errAccess}, {"", 429, errAccess}, {"", 502, errModel},
	} {
		model.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
			defer r.Body.Close()
			body, err := io.ReadAll(r.Body)
			if err != nil || r.Header.Get("Authorization") != "Bearer "+key || r.Method != "POST" || r.URL.String() != "https://api.deepseek.com/chat/completions" || bytes.Contains(body, []byte(key)) {
				t.Fatal("incorrect model request")
			}
			if !bytes.Contains(body, []byte(`"model":"deepseek-flash"`)) || !bytes.Contains(body, []byte("data:image/jpeg;base64,"+base64.StdEncoding.EncodeToString(frame))) {
				t.Fatal("image missing")
			}
			answer, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop", "message": map[string]string{"content": tc.content}}}})
			return &http.Response{StatusCode: tc.code, Body: io.NopCloser(bytes.NewReader(answer))}, nil
		})
		if _, err := model.choose(t.Context(), frame, "uk", nil); !errors.Is(err, tc.want) {
			t.Errorf("%q HTTP %d: %v, want %v", tc.content, tc.code, err, tc.want)
		}
	}
}

// No outgoing page requests. The fixture advances only if Chrome actually
// receives the correct Unicode participant name and clicks the right answer.
func TestChromiumQuiz(t *testing.T) {
	chrome := os.Getenv("KT_TEST_CHROME")
	if chrome == "" {
		t.Skip("set KT_TEST_CHROME to run the offline browser test")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	tab, cleanup, err := launch(ctx, chrome)
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	const html = `<!doctype html><meta charset=utf-8><style>body{background:#f00}input,button{display:block;width:300px;height:80px}</style>
	<input id="p"><button onclick="if (p.value==='Лис Олена') {document.body.style.background='#00f'; this.hidden=true;document.querySelector('input').remove();this.remove()}">Join</button>
	<button onclick="document.body.style.background='#0f0';document.body.style.height='1450px'">2 + 2 = 4</button>`
	if err := tab.navigate(exampleLink, func(req *fetch.EventRequestPaused) {
		_, _ = chromedp.Call(tab.ctx, fetch.FulfillRequest, fetch.FulfillRequestParams{RequestID: req.RequestID, ResponseCode: 200, ResponseHeaders: []*fetch.HeaderEntry{{Name: "Content-Type", Value: "text/html; charset=utf-8"}}, Body: []byte(html)})
	}); err != nil {
		t.Fatal(err)
	}
	var prev []byte
	choose := func(_ context.Context, frame []byte, _ string, h []Step) (Step, error) {
		img, err := jpeg.Decode(bytes.NewReader(frame))
		if err != nil {
			t.Fatal(err)
		}
		if img.Bounds().Dx() != width || img.Bounds().Dy() != height {
			t.Fatal(img.Bounds())
		}
		r, g, b, _ := img.At(600, 500).RGBA()
		if g > 60000 && len(h) == 3 {
			return Step{Action: "done", Note: "1 / 1"}, nil
		}
		x, y := 60, 45
		if b > 60000 && len(h) == 2 && changed(prev, frame) {
			return Step{Action: "answer", X: &x, Y: &y}, nil
		}
		if r > 60000 && len(h) == 0 {
			return Step{Action: "name", X: &x, Y: &y}, nil
		}
		if r > 60000 && len(h) == 1 {
			prev = frame
			y = 135
			return Step{Action: "join", X: &x, Y: &y}, nil
		}
		t.Fatalf("unexpected screen after %d actions (rgb=%d,%d,%d)", len(h), r, g, b)
		return Step{}, errModel
	}
	var last Progress
	state := play(ctx, tab, Input{exampleLink, "Лис Олена", "uk"}, choose, nil, func(p Progress) { last = p }, 120*time.Millisecond)
	if state != "done" || last.Note != "1 / 1" || last.Step != 4 {
		t.Fatalf("final status %s at step %d", state, last.Step)
	}
	imageSize, err := jpeg.DecodeConfig(bytes.NewReader(last.Frame))
	if err != nil || imageSize.Width != width || imageSize.Height < 1450 {
		t.Fatalf("summary below fold missing: %+v %v", imageSize, err)
	}
}
