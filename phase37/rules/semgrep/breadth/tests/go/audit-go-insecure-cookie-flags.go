// Test file for audit-go-insecure-cookie-flags.
package fixtures

import "net/http"

func flaggedSecure() *http.Cookie {
	// ruleid: audit-go-insecure-cookie-flags
	return &http.Cookie{Name: "sid", Value: "x", Secure: false, HttpOnly: true}
}

func flaggedHttpOnly() *http.Cookie {
	// ruleid: audit-go-insecure-cookie-flags
	return &http.Cookie{Name: "sid", Value: "x", Secure: true, HttpOnly: false}
}

func okBoth() *http.Cookie {
	// ok: audit-go-insecure-cookie-flags
	return &http.Cookie{Name: "sid", Value: "x", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode}
}

func okNotACookie() map[string]bool {
	// ok: audit-go-insecure-cookie-flags
	return map[string]bool{"Secure": false}
}
