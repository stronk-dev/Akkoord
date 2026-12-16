package main

import (
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// healthcheck asks a running server's /healthz and fails unless it answers
// 200. It is the container's HEALTHCHECK (Dockerfile): the distroless image
// has no curl or shell. -addr is the server's listen address; a wildcard or
// empty host means this machine (127.0.0.1).
func healthcheck(args []string) error {
	fs := flag.NewFlagSet("healthcheck", flag.ExitOnError)
	addr := fs.String("addr", "127.0.0.1:8080", "the server's listen address (as passed to -addr)")
	timeout := fs.Duration("timeout", 3*time.Second, "give up after this long")
	fs.Parse(args)
	u, err := healthURL(*addr)
	if err != nil {
		return err
	}
	return checkHealth(u, *timeout)
}

// healthURL turns a listen address into the /healthz URL to ask.
func healthURL(addr string) (string, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return "", fmt.Errorf("healthcheck: -addr %q: %w", addr, err)
	}
	if port == "" {
		return "", fmt.Errorf("healthcheck: -addr %q has no port", addr)
	}
	if ip := net.ParseIP(host); host == "" || (ip != nil && ip.IsUnspecified()) {
		host = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(host, port) + "/healthz", nil
}

func checkHealth(url string, timeout time.Duration) error {
	c := &http.Client{Timeout: timeout}
	resp, err := c.Get(url)
	if err != nil {
		return fmt.Errorf("healthcheck: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("healthcheck: %s: %s", resp.Status, strings.TrimSpace(string(body)))
	}
	fmt.Print(string(body))
	return nil
}
