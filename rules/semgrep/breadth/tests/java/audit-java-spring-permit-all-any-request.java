// Test file for audit-java-spring-permit-all-any-request.
class PermitAllConfig {
    void flagged(Object http) throws Exception {
        // ruleid: audit-java-spring-permit-all-any-request
        registry.anyRequest().permitAll();
    }

    void flaggedChained() {
        // ruleid: audit-java-spring-permit-all-any-request
        auth.requestMatchers("/health").permitAll().anyRequest().permitAll();
    }

    void okExplicitPublicPathThenAuthenticated() {
        // ok: audit-java-spring-permit-all-any-request
        auth.requestMatchers("/health").permitAll().anyRequest().authenticated();
    }

    void okDenyAll() {
        // ok: audit-java-spring-permit-all-any-request
        registry.anyRequest().denyAll();
    }
}
