// Test file for audit-java-weak-hash-md5-sha1.
import java.security.MessageDigest;

class Hashes {
    byte[] flaggedMd5(byte[] in) throws Exception {
        // ruleid: audit-java-weak-hash-md5-sha1
        return MessageDigest.getInstance("MD5").digest(in);
    }

    byte[] flaggedSha1(byte[] in) throws Exception {
        // ruleid: audit-java-weak-hash-md5-sha1
        return MessageDigest.getInstance("SHA-1").digest(in);
    }

    String flaggedCommons(String in) {
        // ruleid: audit-java-weak-hash-md5-sha1
        return DigestUtils.md5Hex(in);
    }

    byte[] okSha256(byte[] in) throws Exception {
        // ok: audit-java-weak-hash-md5-sha1
        return MessageDigest.getInstance("SHA-256").digest(in);
    }

    String okCommonsSha256(String in) {
        // ok: audit-java-weak-hash-md5-sha1
        return DigestUtils.sha256Hex(in);
    }
}
