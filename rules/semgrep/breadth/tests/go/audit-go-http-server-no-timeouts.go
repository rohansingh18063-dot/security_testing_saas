// Test file for audit-go-http-server-no-timeouts.
package fixtures

import (
	"net/http"
	"time"
)

func flaggedListen(h http.Handler) error {
	// ruleid: audit-go-http-server-no-timeouts
	return http.ListenAndServe(":8080", h)
}

func flaggedLiteral(h http.Handler) error {
	// ruleid: audit-go-http-server-no-timeouts
	srv := &http.Server{Addr: ":8080", Handler: h}
	return srv.ListenAndServe()
}

func okWithTimeouts(h http.Handler) error {
	// ok: audit-go-http-server-no-timeouts
	srv := &http.Server{Addr: ":8080", Handler: h, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second}
	return srv.ListenAndServe()
}

func okReadTimeoutOnly(h http.Handler) error {
	// ok: audit-go-http-server-no-timeouts
	srv := &http.Server{Addr: ":8080", Handler: h, ReadTimeout: 10 * time.Second}
	return srv.ListenAndServe()
}
