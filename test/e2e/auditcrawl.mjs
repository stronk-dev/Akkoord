// The runner job for the audit crawler (audit-crawl.mjs). Job names are
// plain words (map.txt and the remote runner's ONLY), so this file only
// loads the crawler: make e2e-remote ONLY=auditcrawl REMOTE_SHOTS=1.
import './audit-crawl.mjs';
