// Test file for audit-go-jwt-hardcoded-secret. All values are obviously fake.
package fixtures

import (
	"crypto/hmac"
	"crypto/sha256"
	"os"

	"github.com/golang-jwt/jwt/v5"
)

func flaggedSign(t *jwt.Token) (string, error) {
	// ruleid: audit-go-jwt-hardcoded-secret
	return t.SignedString([]byte("fake-not-a-real-key"))
}

func flaggedHmac(msg []byte) []byte {
	// ruleid: audit-go-jwt-hardcoded-secret
	m := hmac.New(sha256.New, []byte("fake-not-a-real-key"))
	m.Write(msg)
	return m.Sum(nil)
}

func okFromEnv(t *jwt.Token) (string, error) {
	// ok: audit-go-jwt-hardcoded-secret
	return t.SignedString([]byte(os.Getenv("JWT_SIGNING_KEY")))
}

func okHmacFromVariable(key, msg []byte) []byte {
	// ok: audit-go-jwt-hardcoded-secret
	m := hmac.New(sha256.New, key)
	m.Write(msg)
	return m.Sum(nil)
}
