// Test file for audit-java-resttemplate-no-timeout.
import java.time.Duration;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.web.client.RestTemplate;

class Clients {
    RestTemplate flagged() {
        // ruleid: audit-java-resttemplate-no-timeout
        return new RestTemplate();
    }

    RestTemplate flaggedField() {
        // ruleid: audit-java-resttemplate-no-timeout
        RestTemplate rt = new RestTemplate();
        return rt;
    }

    RestTemplate okBuilder(RestTemplateBuilder b) {
        // ok: audit-java-resttemplate-no-timeout
        return b.setConnectTimeout(Duration.ofSeconds(2)).setReadTimeout(Duration.ofSeconds(5)).build();
    }

    RestTemplate okFactory(org.springframework.http.client.ClientHttpRequestFactory f) {
        // ok: audit-java-resttemplate-no-timeout
        return new RestTemplate(f);
    }
}
