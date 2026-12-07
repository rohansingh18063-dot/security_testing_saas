// Test file for audit-go-error-detail-to-client.
package fixtures

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
)

func flaggedHttpError(w http.ResponseWriter, r *http.Request) {
	err := load()
	if err != nil {
		// ruleid: audit-go-error-detail-to-client
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

func flaggedWrite(w http.ResponseWriter, r *http.Request) {
	dbErr := load()
	if dbErr != nil {
		// ruleid: audit-go-error-detail-to-client
		w.Write([]byte(dbErr.Error()))
	}
}

func flaggedGin(c *gin.Context) {
	err := load()
	if err != nil {
		// ruleid: audit-go-error-detail-to-client
		c.JSON(500, gin.H{"error": err.Error()})
	}
}

func okGeneric(w http.ResponseWriter, r *http.Request) {
	err := load()
	if err != nil {
		log.Printf("load failed: %v", err)
		// ok: audit-go-error-detail-to-client
		http.Error(w, "Something went wrong", http.StatusInternalServerError)
	}
}

func okNotAnError(w http.ResponseWriter, r *http.Request, v validator) {
	// ok: audit-go-error-detail-to-client
	http.Error(w, v.Error(), http.StatusBadRequest)
}
