// Test file for audit-java-log-sensitive-variable.
class Logging {
    void flaggedPassword(String password) {
        // ruleid: audit-java-log-sensitive-variable
        log.info("login attempt {}", password);
    }

    void flaggedToken(String accessToken) {
        // ruleid: audit-java-log-sensitive-variable
        logger.debug("token is {}", accessToken);
    }

    void flaggedGetter(Credentials c) {
        // ruleid: audit-java-log-sensitive-variable
        log.warn("creds {}", c.getPassword());
    }

    void okMessageMentionsPassword(String userId) {
        // ok: audit-java-log-sensitive-variable
        log.info("password reset email sent to user {}", userId);
    }

    void okOtherVariable(String userId) {
        // ok: audit-java-log-sensitive-variable
        log.info("login attempt for {}", userId);
    }

    void okNotALogger(String password) {
        // ok: audit-java-log-sensitive-variable
        encoder.encode(password);
    }
}
