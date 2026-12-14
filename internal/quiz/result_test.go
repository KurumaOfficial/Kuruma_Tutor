package quiz

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"testing"
)

func TestReadFinalScore(t *testing.T) {
	frame := []byte("only the final screenshot")
	client := newModel("local-test-value")
	client.client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		defer req.Body.Close()
		payload, err := io.ReadAll(req.Body)
		if err != nil || !bytes.Contains(payload, []byte(base64.StdEncoding.EncodeToString(frame))) || bytes.Contains(payload, []byte("Previous actions")) {
			t.Fatal("expected the final image without earlier actions")
		}
		const score = `{"grade":0,"maxGrade":12,"percent":0,"points":0,"maxPoints":5.5,"correct":0,"incorrect":4,"skipped":1,"total":5}`
		response, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop", "message": map[string]string{"content": score}}}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(response))}, nil
	})
	r := client.summarize(t.Context(), frame)
	if r == nil || r.Grade == nil || *r.Grade != 0 || r.Percent == nil || *r.Percent != 0 || r.Correct == nil || *r.Correct != 0 || r.MaxPoints == nil || *r.MaxPoints != 5.5 || r.Partial != nil {
		t.Fatalf("missing or fabricated metrics: %+v", r)
	}
	if r := parseResult(`{"grade":13,"maxGrade":12,"percent":110,"total":5,"correct":4,"incorrect":4}`); r == nil || r.Total == nil || r.Correct != nil || r.Incorrect != nil || r.Grade != nil || r.Percent != nil {
		t.Fatalf("inconsistent scores: %+v", r)
	}
	for _, text := range []string{`{}`, `{"percent":-1}`, `{"incorrect":-5}`, `{"grade":"unknown"}`, `{"points":2,"maxPoints":0}`, `{"grade":12} {}`} {
		if parseResult(text) != nil {
			t.Errorf("accepted an invalid or missing score: %s", text)
		}
	}
}

type failingFinalScreen struct{ scriptedScreen }

func (*failingFinalScreen) finalFrame() ([]byte, error) { return nil, errors.New("capture failed") }

func TestFinalScreenSurvivesMissingStatistics(t *testing.T) {
	for _, tc := range []struct {
		name string
		tab  screen
		want string
	}{
		{"summary unavailable", &scriptedScreen{frame: []byte("recognized screen")}, "final screenshot"},
		{"page closed", &failingFinalScreen{scriptedScreen{frame: []byte("recognized screen")}}, "recognized screen"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			choose := func(_ context.Context, _ []byte, _ string, h []Step) (Step, error) {
				x, y := 300, 100+len(h)*90
				return Step{Action: []string{"name", "join", "answer", "done"}[len(h)], X: &x, Y: &y, Note: "finished"}, nil
			}
			var last Progress
			state := play(t.Context(), tc.tab, Input{exampleLink, "Олена", "uk"}, choose, func(context.Context, []byte) *Result { return nil }, func(p Progress) { last = p }, 0)
			if state != "done" || last.Result != nil || string(last.Frame) != tc.want {
				t.Fatalf("state %s, frame %q", state, last.Frame)
			}
		})
	}
}
