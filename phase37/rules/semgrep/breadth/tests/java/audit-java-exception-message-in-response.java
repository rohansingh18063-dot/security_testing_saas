// Test file for audit-java-exception-message-in-response.
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;

class ErrorResponses {
    ResponseEntity<String> flaggedCatch() {
        try {
            return ResponseEntity.ok(load());
        } catch (Exception e) {
            // ruleid: audit-java-exception-message-in-response
            return ResponseEntity.status(500).body(e.getMessage());
        }
    }

    ResponseEntity<String> flaggedNew() {
        try {
            return ResponseEntity.ok(load());
        } catch (RuntimeException ex) {
            // ruleid: audit-java-exception-message-in-response
            return new ResponseEntity<>(ex.getMessage(), org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<String> flaggedHandler(Exception e) {
        // ruleid: audit-java-exception-message-in-response
        return ResponseEntity.status(500).body(e.getMessage());
    }

    ResponseEntity<String> okGeneric() {
        try {
            return ResponseEntity.ok(load());
        } catch (Exception e) {
            log.error("load failed", e);
            // ok: audit-java-exception-message-in-response
            return ResponseEntity.status(500).body("Something went wrong. Reference: " + errorId());
        }
    }

    ResponseEntity<String> okNoException() {
        // ok: audit-java-exception-message-in-response
        return ResponseEntity.status(404).body("Not found");
    }
}
