package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"time"

	"example.com/tasklog"
)

type createRequest struct {
	tasklog.Plan
	WorkspaceID string `json:"workspaceId"`
}

type jobView struct {
	tasklog.Job
	Events []tasklog.Event `json:"events"`
}

type jobResponse struct {
	Job jobView `json:"job"`
}

func respond(w http.ResponseWriter, code int, job tasklog.Job, events []tasklog.Event) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(jobResponse{Job: jobView{Job: job, Events: events}})
}

func readScope(r *http.Request, token string) (tasklog.Scope, bool) {
	var scope tasklog.Scope
	if token == "" || r.Header.Get("x-task-token") != token {
		return scope, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(r.Header.Get("x-edge-context"))
	if err != nil || json.Unmarshal(raw, &scope) != nil {
		return scope, false
	}
	return scope, scope.TenantID != "" && scope.SubjectID != ""
}

func main() {
	token := os.Getenv("TASK_INTERNAL_TOKEN")
	if token == "" {
		log.Fatal("请设置本地演示用的 TASK_INTERNAL_TOKEN")
	}
	store := tasklog.NewStore(time.Now)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/jobs", func(w http.ResponseWriter, r *http.Request) {
		scope, ok := readScope(r, token)
		if !ok {
			http.Error(w, "无权调用课堂执行器", http.StatusUnauthorized)
			return
		}
		var req createRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.WorkspaceID == "" || req.RunID == "" {
			http.Error(w, "缺少派发数据", http.StatusBadRequest)
			return
		}
		scope.WorkspaceID = req.WorkspaceID
		job, created, err := store.Create(scope, req.Plan)
		if errors.Is(err, tasklog.ErrConflict) {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		events, err := store.Events(scope, job.RunID, 0)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if !created {
			respond(w, http.StatusOK, job, events)
			return
		}

		// 同步填入课堂的固定进度，让演示无需计时或真实下游。
		if err := recordSample(store, scope, job); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		respond(w, http.StatusCreated, job, events)
	})
	mux.HandleFunc("GET /v1/jobs/{runId}", func(w http.ResponseWriter, r *http.Request) {
		scope, ok := readScope(r, token)
		if !ok {
			http.Error(w, "无权调用课堂执行器", http.StatusUnauthorized)
			return
		}
		scope.WorkspaceID = r.URL.Query().Get("workspaceId")
		job, err := store.Lookup(scope, r.PathValue("runId"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		events, err := store.Events(scope, job.RunID, 0)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		respond(w, http.StatusOK, job, events)
	})
	server := &http.Server{
		Addr: "127.0.0.1:18128", Handler: mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Println("课堂 Go 执行器监听 http://" + server.Addr)
	log.Fatal(server.ListenAndServe())
}

func recordSample(store *tasklog.Store, scope tasklog.Scope, job tasklog.Job) error {
	if err := store.Record(scope, job.RunID, job.ExecutionID, 1, "running", "开始复核", ""); err != nil {
		return err
	}
	return store.Record(scope, job.RunID, job.ExecutionID, 1, "succeeded", "工单已创建", "ticket-"+job.JobID)
}
