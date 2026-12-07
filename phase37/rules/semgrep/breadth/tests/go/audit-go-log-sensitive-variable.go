// Test file for audit-go-log-sensitive-variable.
package fixtures

import "log"

type user struct {
	ID       string
	Password string
}

func flaggedVar(password string) {
	// ruleid: audit-go-log-sensitive-variable
	log.Printf("login attempt %s", password)
}

func flaggedField(u user) {
	// ruleid: audit-go-log-sensitive-variable
	log.Println("user", u.Password)
}

func flaggedToken(accessToken string) {
	// ruleid: audit-go-log-sensitive-variable
	log.Printf("token=%s", accessToken)
}

func okMessageOnly(u user) {
	// ok: audit-go-log-sensitive-variable
	log.Printf("password reset requested by %s", u.ID)
}

func okOtherVariable(userID string) {
	// ok: audit-go-log-sensitive-variable
	log.Printf("login attempt for %s", userID)
}
