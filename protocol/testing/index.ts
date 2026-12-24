// Вход пакета договора для тестов (`@sb/protocol/testing`): его берут только тесты, стенды и моки — правило гейта импортов.
// В боевые сборки Host, служб и страницы отсюда ничего не едет.
export * from "./troubles.ts";
export * from "./port.ts";
export * from "./machine.ts";
