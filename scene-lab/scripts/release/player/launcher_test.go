package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLocalGame(t *testing.T) {
	handler := game()
	modules, err := fs.Glob(pages, "pages/assets/*.js")
	if err != nil || len(modules) == 0 {
		t.Fatal("missing built game modules", err)
	}
	for _, tc := range []struct {
		path string
		code int
		kind string
	}{
		{"/", 200, "text/html"},
		{"/game.html", 200, "text/html"},
		{strings.TrimPrefix(modules[0], "pages"), 200, "text/javascript"},
		{"/art/boxer-cover.jpg", 200, "image/jpeg"},
		{"/art/fight/manifest.json", 200, "application/json"},
		{"/art/fight/worker-0.webp", 200, "image/webp"},
		{"/launcher.go", 404, "text/plain"},
		{"/absent", 404, "text/plain"},
	} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if rec.Code != tc.code || !strings.HasPrefix(rec.Header().Get("Content-Type"), tc.kind) || rec.Body.Len() == 0 {
			t.Errorf("%s returned %d %q (%d bytes)", tc.path, rec.Code, rec.Header().Get("Content-Type"), rec.Body.Len())
		}
	}
}
