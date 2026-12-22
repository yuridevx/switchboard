// Вход папки session: то, что берут соседи — экраны и оболочка. Остальное в папке — её устройство: мимо входа в неё не ходят
// (правило гейта импортов); тесты собирают части целиком.
export { AddrOpen, docsPath, type FromFeed } from "./addr.ts";
export { Chat, Conversation, pairKey, PERSIST_TERMS, type Side } from "./Conversation.tsx";
export { type FeedEnv, FeedEnvProvider, Markdown, Rows } from "./Feed.tsx";
export { placed } from "./talk.ts";
