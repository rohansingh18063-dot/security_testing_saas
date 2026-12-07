// Test file for audit-java-spring-noop-password-encoder.
import org.springframework.security.crypto.password.NoOpPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

class EncoderConfig {
    PasswordEncoder flagged() {
        // ruleid: audit-java-spring-noop-password-encoder
        return NoOpPasswordEncoder.getInstance();
    }

    PasswordEncoder flaggedNew() {
        // ruleid: audit-java-spring-noop-password-encoder
        return new NoOpPasswordEncoder();
    }

    PasswordEncoder okBcrypt() {
        // ok: audit-java-spring-noop-password-encoder
        return new BCryptPasswordEncoder();
    }

    PasswordEncoder okFactory() {
        // ok: audit-java-spring-noop-password-encoder
        return org.springframework.security.crypto.factory.PasswordEncoderFactories.createDelegatingPasswordEncoder();
    }
}
