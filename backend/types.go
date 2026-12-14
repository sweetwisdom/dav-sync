package main

type Protocol string

const (
	WebDAV Protocol = "webdav"
	AList  Protocol = "alist"
)

type Connection struct {
	ID       string   `json:"id"`
	Protocol Protocol `json:"protocol"`
	Name     string   `json:"name"`
	URL      string   `json:"url"`
	Username string   `json:"username"`
	Status   string   `json:"status"`
}

type Backup struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Local        string `json:"local"`
	ConnectionID string `json:"connectionId"`
	Remote       string `json:"remote"`
	Mode         string `json:"mode"`
	Time         string `json:"time"`
	Exclude      string `json:"exclude"`
	Enabled      bool   `json:"enabled"`
	Color        string `json:"color"`
}

type FileResult struct {
	Path   string `json:"path"`
	Size   string `json:"size"`
	Status string `json:"status"`
	Error  string `json:"error,omitempty"`
}

type Task struct {
	ID                 string  `json:"id"`
	UploadConnectionID string  `json:"uploadConnectionId,omitempty"`
	BackupID           string  `json:"backupId"`
	Name               string  `json:"name"`
	Local              string  `json:"local"`
	Remote             string  `json:"remote"`
	ConnectionName     string  `json:"connectionName"`
	Color              string  `json:"color"`
	Status             string  `json:"status"`
	StartedAt          int64   `json:"startedAt"`
	Elapsed            int     `json:"elapsed"`
	Progress           float64 `json:"progress"`
	Total              int     `json:"total"`
	Done               int     `json:"done"`
	Failed             int     `json:"failed"`
	Skipped            int     `json:"skipped"`
	Current            string  `json:"current"`
	Size               string  `json:"size"`
	Rate               float64 `json:"rate"`
	Error              string  `json:"error,omitempty"`
}

type Preferences struct {
	Startup    bool   `json:"startup"`
	Tray       bool   `json:"tray"`
	Success    bool   `json:"success"`
	Failure    bool   `json:"failure"`
	Concurrent int    `json:"concurrent"`
	Limit      string `json:"limit"`
	History    string `json:"history"`
}
type Config struct {
	Version     int          `json:"version"`
	Connections []Connection `json:"connections"`
	Backups     []Backup     `json:"backups"`
	Preferences Preferences  `json:"preferences"`
}

type Snapshot struct {
	Config  Config    `json:"config"`
	Tasks   []Task    `json:"tasks"`
	Logs    []string  `json:"logs"`
	Rates   []float64 `json:"rates"`
	Warning string    `json:"warning"`
}
