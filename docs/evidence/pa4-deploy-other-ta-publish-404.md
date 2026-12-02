# Live deployment: out-of-class TA Publish request refused

Observation transcribed from the team's Postman screenshot taken on 2 December 2026 at 15:46 local time. The screenshot showed a prefix of a session bearer token; the raw image is not stored in the repository.

```http
POST http://20.89.60.83/labs/80022a7b-cb34-497e-b4bd-eed4e9ff21c5/publish
Authorization: Bearer <redacted ta2 session token>
```

The response was HTTP **404 Not Found** with `type` `https://leetkob.example/problems/lab-not-found`, `status` 404, and detail `No accessible lab found for ID '80022a7b-cb34-497e-b4bd-eed4e9ff21c5'.` The `instance` was `/labs/80022a7b-cb34-497e-b4bd-eed4e9ff21c5/publish`.

This is a manual transcription of the visible request and response, not a raw HTTP export. The full bearer token and password are intentionally omitted. The 404 response avoids revealing another class's lab to this TA.
