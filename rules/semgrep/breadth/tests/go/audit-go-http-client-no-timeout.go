// Test file for audit-go-http-client-no-timeout.
package fixtures

import (
	"net/http"
	"time"
)

func flaggedGet(url string) (*http.Response, error) {
	// ruleid: audit-go-http-client-no-timeout
	return http.Get(url)
}

func flaggedLiteral() *http.Client {
	// ruleid: audit-go-http-client-no-timeout
	return &http.Client{Transport: http.DefaultTransport}
}

func flaggedEmptyLiteral() *http.Client {
	// ruleid: audit-go-http-client-no-timeout
	return &http.Client{}
}

func okTimeout() *http.Client {
	// ok: audit-go-http-client-no-timeout
	return &http.Client{Timeout: 10 * time.Second}
}

func okRequestWithContext(c *http.Client, req *http.Request) (*http.Response, error) {
	// ok: audit-go-http-client-no-timeout
	return c.Do(req)
}
