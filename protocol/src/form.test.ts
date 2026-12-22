import { expect, test } from "vitest";
import { formAnswer, formFields, formReady } from "./form.ts";

test("форма: поля по схеме; пустые необязательные не уходят; обязательные держат кнопку", () => {
  const fields = formFields({ type: "object", required: ["host"], properties: { host: { type: "string", title: "Сервер" }, port: { type: "integer", default: 587 }, tls: { type: "boolean" }, kind: { enum: ["smtp", "api"], enumNames: ["SMTP", "API"] }, note: { type: "string" } } });
  expect(fields.map((f) => [f.key, f.type, f.required])).toEqual([["host", "string", true], ["port", "number", false], ["tls", "boolean", false], ["kind", "enum", false], ["note", "string", false]]);
  expect(fields[3]?.options).toEqual([{ value: "smtp", label: "SMTP" }, { value: "api", label: "API" }]);
  const values = { host: "", port: 587, tls: false, kind: "", note: "" };
  expect(formReady(fields, values)).toBe(false);
  expect(formAnswer(fields, { ...values, host: "mail.example.com" })).toEqual({ action: "accept", content: { host: "mail.example.com", port: 587, tls: false } });
});
