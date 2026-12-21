package main

import (
	"encoding/json"
	"log"
	"net/http"
	"time"
)

func NewHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
	})
	mux.HandleFunc("/echo", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "echo is not implemented", http.StatusNotImplemented)
	})
	mux.HandleFunc("/events", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotImplemented)
	})
	return mux
}

func NewServer(addr string) *http.Server {
	return &http.Server{Addr: addr, Handler: NewHandler(), ReadHeaderTimeout: 2 * time.Second}
}

func main() { log.Fatal(NewServer(":8080").ListenAndServe()) }
