# ADR-001: One identity spine for all segments
Status: proposed · 2026-11-11
A single membership-ID registry issues the tokenized auth IDs cadre use to enter every segment (S1 gated content, S2 surveys/points, S3 comms). Roles are segment-scoped claims on the token, not separate accounts. Rationale: SASTRAVA requires "super blended" segments; separate auth per segment was rejected (MyTDP already suffers fragmented identity).
