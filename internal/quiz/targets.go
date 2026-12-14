package quiz

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"slices"
)

// Give the model pixel measurements of flat, roughly rectangular parts of
// the screenshot. It still decides which (if any) is the intended control.
// This avoids asking it to estimate the precise boundary of adjacent buttons.
type target struct {
	ID     int `json:"id"`
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

// The join page stacks a thin bordered name field above a wide amber button.
// Thin borders sometimes disappear when the JPEG is sampled every other pixel.
// Look for two long horizontal edges above the button at full resolution.
func entryCenter(frame []byte, s Step) (int, int, bool) {
	if !point(s.X, s.Y) {
		return 0, 0, false
	}
	img, err := jpeg.Decode(bytes.NewReader(frame))
	if err != nil || img.Bounds().Size() != image.Pt(width, height) {
		return 0, 0, false
	}
	for _, box := range rectangles(img) {
		if box.Width < 280 || box.Width > 600 || box.Height < 36 || box.Height > 95 || box.X < width/2-40 || box.X > width/2+40 || box.Y < 200 || box.Y > height-120 {
			continue
		}
		r, g, b, _ := img.At(box.X-box.Width/3, box.Y).RGBA()
		if r < 190*257 || g < 100*257 || b+20*257 > g || r < g+10*257 {
			continue
		}
		x, y := box.X, box.Y
		if s.Action == "name" {
			var edges []int
			bottom := box.Y - box.Height/2 - 6
			for row := bottom; row > bottom-140; row-- {
				votes := 0
				for n := -4; n <= 4; n++ {
					col := x + n*box.Width/10
					a := color.GrayModel.Convert(img.At(col, row)).(color.Gray).Y
					b := color.GrayModel.Convert(img.At(col, row-2)).(color.Gray).Y
					if max(a, b)-min(a, b) > 10 {
						votes++
					}
				}
				if votes >= 7 && (len(edges) == 0 || edges[0]-row > 18) {
					edges = append(edges, row)
				}
				if len(edges) == 2 {
					break
				}
			}
			if len(edges) != 2 || edges[0]-edges[1] < 29 || edges[0]-edges[1] > 95 || bottom-edges[0] > 42 {
				continue
			}
			y = (edges[0]+edges[1])/2 - 1
		}
		if *s.X > x-box.Width/2 && *s.X < x+box.Width/2 && *s.Y > y-75 && *s.Y < y+75 {
			return x, y, true
		}
	}
	return 0, 0, false
}

func targets(frame []byte) []target {
	img, err := jpeg.Decode(bytes.NewReader(frame))
	if err != nil || img.Bounds().Size() != image.Pt(width, height) {
		return nil
	}
	return rectangles(img)
}

func rectangles(img image.Image) []target {
	const stride = 2
	const cols, rows = width / stride, height / stride
	pixels := make([]color.RGBA, cols*rows)
	for i := range pixels {
		pixels[i] = color.RGBAModel.Convert(img.At((i%cols)*stride+1, (i/cols)*stride+1)).(color.RGBA)
	}
	var boxes []target
	visited := make([]bool, len(pixels))
	queue := make([]int, 0, cols*rows)
	for start, base := range pixels {
		if visited[start] {
			continue
		}
		visited[start] = true
		queue = append(queue[:0], start)
		left, right, top, bottom := start%cols, start%cols, start/cols, start/cols
		for i := 0; i < len(queue); i++ {
			p := queue[i]
			x, y := p%cols, p/cols
			left, right, bottom = min(left, x), max(right, x), max(bottom, y)
			for _, next := range [...]int{p - cols, p + cols, p - 1, p + 1} {
				if next < 0 || next >= len(pixels) || visited[next] || (x == 0 && next == p-1) || (x == cols-1 && next == p+1) {
					continue
				}
				c := pixels[next]
				if max(c.R, base.R)-min(c.R, base.R) > 10 || max(c.G, base.G)-min(c.G, base.G) > 10 || max(c.B, base.B)-min(c.B, base.B) > 10 {
					continue
				}
				visited[next] = true
				queue = append(queue, next)
			}
		}
		w, h := right-left+1, bottom-top+1
		if w*stride < 55 || h*stride < 25 || w*stride > width-12 || h*stride > height*2/3 || len(queue)*100 < w*h*70 {
			continue
		}
		boxes = append(boxes, target{X: (left+right)*stride/2 + 1, Y: (top+bottom)*stride/2 + 1, Width: w * stride, Height: h * stride})
	}
	if len(boxes) > 32 {
		return nil
	}
	slices.SortFunc(boxes, func(a, b target) int {
		if a.Y != b.Y {
			return a.Y - b.Y
		}
		return a.X - b.X
	})
	for i := range boxes {
		boxes[i].ID = i + 1
	}
	return boxes
}
