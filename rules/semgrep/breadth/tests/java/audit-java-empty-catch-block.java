// Test file for audit-java-empty-catch-block.
class Swallow {
    void flagged() {
        try {
            work();
            // ruleid: audit-java-empty-catch-block
        } catch (Exception e) {
        }
    }

    void flaggedIo() {
        try {
            work();
            // ruleid: audit-java-empty-catch-block
        } catch (java.io.IOException ignored) {
        }
    }

    void okLogged() {
        try {
            work();
        } catch (Exception e) {
            // ok: audit-java-empty-catch-block
            log.error("work failed", e);
        }
    }

    void okRethrown() {
        try {
            work();
        } catch (Exception e) {
            // ok: audit-java-empty-catch-block
            throw new IllegalStateException(e);
        }
    }
}
