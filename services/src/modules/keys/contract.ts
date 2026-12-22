// Что модуль keys отдаёт соседям по службам: ресурсы с часами сброса окон, срок оплаты аккаунта Claude, запись подписки, платежа и тарифа ресурса, пароль базы для подключения мастерской, ключ провайдера компьютеров.
export { addPay, paysOn, resources, setPaid, setSub, setTier, subsOn, type Resource } from "./plan.ts";
export { type Sub } from "./store.ts";
export { cloudKey, password } from "./value.ts";
