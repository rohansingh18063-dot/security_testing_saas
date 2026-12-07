// Test file for audit-go-weak-hash-password.
package fixtures

import (
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
)

func flaggedMd5(password string) [16]byte {
	// ruleid: audit-go-weak-hash-password
	return md5.Sum([]byte(password))
}

func flaggedSha1(userPassword string) [20]byte {
	// ruleid: audit-go-weak-hash-password
	return sha1.Sum([]byte(userPassword))
}

func okChecksum(blob []byte) [16]byte {
	// ok: audit-go-weak-hash-password
	return md5.Sum(blob)
}

func okSha256Password(password string) [32]byte {
	// ok: audit-go-weak-hash-password
	return sha256.Sum256([]byte(password))
}
