// Test file for audit-java-jwt-hardcoded-key. All values are obviously fake.
import java.nio.charset.StandardCharsets;

class JwtKeys {
    static final String FROM_ENV = System.getenv("JWT_SIGNING_KEY");

    Object flaggedKeys() {
        // ruleid: audit-java-jwt-hardcoded-key
        return Keys.hmacShaKeyFor("fake-not-a-real-key-fake-not-a-real-key".getBytes(StandardCharsets.UTF_8));
    }

    Object flaggedSignWith(Object builder) {
        // ruleid: audit-java-jwt-hardcoded-key
        return builder.signWith(SignatureAlgorithm.HS256, "fake-not-a-real-key");
    }

    Object flaggedAuth0() {
        // ruleid: audit-java-jwt-hardcoded-key
        return Algorithm.HMAC256("fake-not-a-real-key");
    }

    Object okFromEnvironment() {
        // ok: audit-java-jwt-hardcoded-key
        return Keys.hmacShaKeyFor(FROM_ENV.getBytes(StandardCharsets.UTF_8));
    }

    Object okAuth0FromConfig(String secret) {
        // ok: audit-java-jwt-hardcoded-key
        return Algorithm.HMAC256(secret);
    }
}
