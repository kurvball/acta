---
'@kurvball/acta': minor
---

Export to OpenTelemetry and back: `toOtlp` and `acta otel export` write a record as OTLP/JSON spans by the GenAI conventions (a run is invoke_agent, a model call chat, a tool step execute_tool), with content only on request; `fromOtlp` and `acta otel import` read spans back into a record, whole when Acta wrote them and by the conventions when another tool did. A record exported with content and imported back has the same canonical form.
