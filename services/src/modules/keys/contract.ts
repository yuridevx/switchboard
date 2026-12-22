// Что модуль keys отдаёт соседям по службам: ресурсы с часами сброса окон, срок оплаты аккаунта Claude, запись подписки, платежа и тарифа ресурса, пароль базы для подключения мастерской, ключ провайдера компьютеров.
export { addPay, cloudKey, password, paysOn, resources, setPaid, setSub, setTier, subsOn, type Resource, type Sub } from "./keys.ts";
