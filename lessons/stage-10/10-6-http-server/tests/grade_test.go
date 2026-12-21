package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHealthzReturnsJSON(t *testing.T) {
	response := httptest.NewRecorder()
	NewHandler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", response.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatalf("health response is not JSON: %v", err)
	}
	if body["status"] != "ok" {
		t.Fatalf("expected status ok, got %q", body["status"])
	}
}

func TestServerHasReadHeaderTimeout(t *testing.T) {
	if NewServer(":0").ReadHeaderTimeout <= 0 {
		t.Fatal("read header timeout is not configured")
	}
}

func TestRequestIDMiddlewareEchoesIncomingID(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	request.Header.Set("X-Request-ID", "request-123")
	response := httptest.NewRecorder()
	NewHandler().ServeHTTP(response, request)
	if response.Header().Get("X-Request-ID") != "request-123" {
		t.Fatal("request ID was not echoed")
	}
}

func TestEchoReturnsJSONPayload(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/echo", strings.NewReader(`{"message":"hello"}`))
	response := httptest.NewRecorder()
	NewHandler().ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", response.Code)
	}
	if !strings.Contains(response.Body.String(), `"message":"hello"`) {
		t.Fatalf("unexpected body %q", response.Body.String())
	}
}

func TestEchoRejectsInvalidJSON(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/echo", strings.NewReader("{"))
	response := httptest.NewRecorder()
	NewHandler().ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", response.Code)
	}
}

func TestEventsSendsSSEFrame(t *testing.T) {
	server := httptest.NewServer(NewHandler())
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	request, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/events", nil)
	response, err := server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", response.StatusCode)
	}
	if !strings.HasPrefix(response.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatal("content type is not SSE")
	}
	data, err := bufio.NewReader(response.Body).ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(data, "event: ready") {
		t.Fatalf("unexpected SSE data %q", data)
	}
}
