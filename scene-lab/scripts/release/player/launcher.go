// The packager places this file alongside the staged Pages build.
package main

import (
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"time"
)

//go:embed all:pages
var pages embed.FS

func game() http.Handler {
	root, err := fs.Sub(pages, "pages")
	if err != nil {
		log.Fatal(err)
	}
	// A clean Windows machine may have no browser MIME associations for modules.
	for ext, kind := range map[string]string{
		".js": "text/javascript", ".css": "text/css", ".webp": "image/webp",
		".woff2": "font/woff2", ".json": "application/json",
	} {
		if err := mime.AddExtensionType(ext, kind); err != nil {
			log.Fatal(err)
		}
	}
	return http.FileServerFS(root)
}

func openBrowser(url string) error {
	switch runtime.GOOS {
	case "windows":
		return exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", url).Run()
	case "darwin":
		return exec.Command("open", url).Run()
	default:
		return exec.Command("xdg-open", url).Run()
	}
}

func main() {
	noBrowser := flag.Bool("no-browser", false, "show the game address without launching a browser")
	port := flag.Int("port", 47911, "local port (the browser stores progress separately for each port)")
	flag.Parse()

	// Keep the same origin between launches so Story progress survives a restart.
	ln, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		log.Fatalf("Не удалось открыть порт %d. Проверьте, не запущена ли уже игра. %v", *port, err)
	}
	url := "http://" + ln.Addr().String() + "/"
	fmt.Println("Месть Боксёра 2   •   " + url)
	fmt.Println("Оставьте это окно открытым на время игры. Для выхода нажмите Ctrl+C.")
	server := &http.Server{Handler: game(), ReadHeaderTimeout: 5 * time.Second}
	if !*noBrowser {
		go func() {
			if err := openBrowser(url); err != nil {
				fmt.Println("Откройте игру в браузере по адресу " + url)
			}
		}()
	}
	log.Fatal(server.Serve(ln))
}
