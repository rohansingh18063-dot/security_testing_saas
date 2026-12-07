// Test file for audit-java-print-stack-trace.
class StackTraces {
    void flagged() {
        try {
            work();
        } catch (Exception e) {
            // ruleid: audit-java-print-stack-trace
            e.printStackTrace();
        }
    }

    void flaggedOther() {
        try {
            work();
        } catch (java.io.IOException ex) {
            // ruleid: audit-java-print-stack-trace
            ex.printStackTrace();
        }
    }

    void okLogged() {
        try {
            work();
        } catch (Exception e) {
            // ok: audit-java-print-stack-trace
            log.error("work failed", e);
        }
    }

    void okRethrown() throws Exception {
        try {
            work();
        } catch (Exception e) {
            // ok: audit-java-print-stack-trace
            throw new IllegalStateException("work failed", e);
        }
    }
}
