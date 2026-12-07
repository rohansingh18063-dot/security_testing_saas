// Test file for audit-java-spring-csrf-disabled.
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;

class SecurityConfigCsrf {
    void flagged(HttpSecurity http) throws Exception {
        // ruleid: audit-java-spring-csrf-disabled
        http.csrf().disable();
    }

    void flaggedMethodRef(HttpSecurity http) throws Exception {
        // ruleid: audit-java-spring-csrf-disabled
        http.csrf(AbstractHttpConfigurer::disable);
    }

    void flaggedLambda(HttpSecurity http) throws Exception {
        // ruleid: audit-java-spring-csrf-disabled
        http.csrf(c -> c.disable());
    }

    void okDefault(HttpSecurity http) throws Exception {
        // ok: audit-java-spring-csrf-disabled
        http.authorizeHttpRequests(a -> a.anyRequest().authenticated());
    }

    void okCustomised(HttpSecurity http) throws Exception {
        // ok: audit-java-spring-csrf-disabled
        http.csrf(c -> c.ignoringRequestMatchers("/webhooks/**"));
    }
}
