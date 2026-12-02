# Live deployment: student Publish request refused

Observation transcribed from the team's Postman screenshot taken on 2 December 2026 at 15:39 local time. The screenshot contained a visible prefix of a session bearer token, so the raw image is not stored in the repository.

```http
POST http://20.89.60.83/labs/80022a7b-cb34-497e-b4bd-eed4e9ff21c5/publish
Authorization: Bearer <redacted student1 session token>
```

The response was HTTP **403 Forbidden**:

```json
{
  "type": "https://leetkob.example/problems/role-forbidden",
  "title": "Forbidden",
  "status": 403,
  "detail": "Only teaching assistants (role \"ta\") can publish lab marks.",
  "instance": "/labs/80022a7b-cb34-497e-b4bd-eed4e9ff21c5/publish"
}
```

This is a manual transcription of the visible request and response, not a raw HTTP export. The lab ID matches the PA#4 demo lab used in the pending-review TA Publish test. The full bearer token and password are intentionally omitted.
