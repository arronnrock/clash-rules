# VPS Surge profile gateway

The gateway reads the Sub-Store `All` collection over loopback, renders the
versioned Surge template, and listens only on `127.0.0.1:23134`. Nginx retains
the existing public HTTPS URL and forwards authenticated requests to it.
Every client GET refreshes before returning; a failed fetch or validation
returns 503 and leaves the last good profile intact. A systemd timer also
refreshes every three hours. Concurrent refreshes are serialized.

Runtime files under `/var/lib/surge-profile-gateway` include credentials and
generated nodes; keep that directory private and never commit its contents.
Install a reviewed, pushed repository revision containing `gateway.py`,
`surge/surge.conf`, and `surge/scripts/macmini/render_surge.py` together. Keep
the previous release and Nginx configuration for rollback; test the private
gateway and the existing public URL before considering the migration complete.
