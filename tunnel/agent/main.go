// rd.exe: keeps an outbound WebSocket to the Cloudflare relay Worker and pipes
// it to the PC's local VNC server, so remote desktop needs only HTTPS 443 out.
// The Worker sends "join" when a browser viewer attaches and "leave" when the
// last one goes; each "join" opens a fresh VNC TCP connection (the VNC server's
// greeting is per-connection).
// Config: rd.txt next to the exe, one "key=value" per line:
//   worker=wss://eddoc-rd.adambaik39.workers.dev
//   pc=red2
//   token=<RD_TOKEN>
//   vnc=127.0.0.1:5900   (optional)
package main

import (
	"bufio"
	"log"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type conf struct{ worker, pc, token, vnc string }

func main() {
	exe, _ := os.Executable()
	dir := filepath.Dir(exe)
	if lf, err := os.OpenFile(filepath.Join(dir, "rd.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644); err == nil {
		defer lf.Close()
		log.SetOutput(lf)
	}
	c := readConf(filepath.Join(dir, "rd.txt"))
	for {
		err := serve(c)
		log.Printf("relay: %v", err)
		time.Sleep(3 * time.Second)
	}
}

func readConf(path string) conf {
	c := conf{vnc: "127.0.0.1:5900"}
	f, err := os.Open(path)
	if err != nil {
		log.Fatalf("config %s: %v", path, err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		k, v, ok := strings.Cut(strings.TrimSpace(sc.Text()), "=")
		if !ok {
			continue
		}
		switch k {
		case "worker":
			c.worker = strings.TrimRight(v, "/")
		case "pc":
			c.pc = v
		case "token":
			c.token = v
		case "vnc":
			c.vnc = v
		}
	}
	return c
}

func serve(c conf) error {
	u := c.worker + "/agent?pc=" + url.QueryEscape(c.pc) + "&t=" + url.QueryEscape(c.token)
	ws, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		return err
	}
	log.Printf("relay: connected %s", c.pc)

	var wmu sync.Mutex // gorilla allows one concurrent writer
	writeWS := func(mt int, b []byte) error {
		wmu.Lock()
		defer wmu.Unlock()
		return ws.WriteMessage(mt, b)
	}

	var mu sync.Mutex // guards cur
	var cur net.Conn
	closeConn := func() {
		mu.Lock()
		if cur != nil {
			cur.Close()
			cur = nil
		}
		mu.Unlock()
	}
	openConn := func() {
		closeConn()
		conn, err := net.DialTimeout("tcp", c.vnc, 5*time.Second)
		if err != nil {
			log.Printf("relay: vnc dial: %v", err)
			return
		}
		mu.Lock()
		cur = conn
		mu.Unlock()
		go func() { // local VNC server -> Worker
			buf := make([]byte, 32*1024)
			for {
				n, err := conn.Read(buf)
				if n > 0 {
					if werr := writeWS(websocket.BinaryMessage, buf[:n]); werr != nil {
						return
					}
				}
				if err != nil {
					conn.Close()
					return
				}
			}
		}()
	}

	ws.SetReadDeadline(time.Now().Add(90 * time.Second))
	ws.SetPongHandler(func(string) error {
		ws.SetReadDeadline(time.Now().Add(90 * time.Second))
		return nil
	})
	go func() { // keepalive; Cloudflare answers pings
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for range t.C {
			if err := ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(10*time.Second)); err != nil {
				ws.Close()
				return
			}
		}
	}()

	readErr := make(chan error, 1)
	go func() {
		for {
			mt, data, err := ws.ReadMessage()
			if err != nil {
				readErr <- err
				return
			}
			if mt == websocket.TextMessage {
				switch string(data) {
				case "join":
					openConn()
					continue
				case "leave":
					closeConn()
					continue
				}
			}
			mu.Lock()
			conn := cur
			mu.Unlock()
			if conn != nil {
				if _, err := conn.Write(data); err != nil {
					conn.Close()
				}
			}
		}
	}()
	err = <-readErr
	ws.Close()
	closeConn()
	return err
}
