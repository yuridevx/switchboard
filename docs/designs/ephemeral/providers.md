# Временные машины под сессию: провайдеры

Снято 22 декабря 2026 с открытых страниц: ничего не куплено, никуда не входили, на живых машинах ничего не проверено.

**Как читать**

- **НП** — не подтверждено на странице провайдера. Причина — рядом или в разделе «Не подтверждено».
- **расчёт** — умножение цен со страницы, на самой странице этого числа нет.
- **вывод** — следует из документации, но прямо в ней не сказано.
- Цены без НДС: AWS, Fly, Cloudflare, GKE и песочницы — в долларах, Hetzner — в евро. Месяц в расчётах — 730 ч, у Fly — 720 ч (так считает он сам).
- Нужная форма: 2–4 vCPU, 8 ГБ, диск 20–40 ГБ, часы–сутки, наружу HTTPS и WebSocket, запись в cgroup v2 (подгруппа, `cgroup.kill`, `cgroup.freeze`).

## Сводка

| провайдер | старт | час 2/8 | час 4/8 | простой | предел жизни | свой срок с рождения | запись в cgroup v2 | что забывают |
|---|---|---|---|---|---|---|---|---|
| **EC2 on-demand** (Франкфурт) | ~14 с до user data, замер 2023 | $0.096 t3.large; $0.139 m7a.large | $0.234 c7a.xlarge | диск | нет | нет; снаружи — EventBridge Scheduler | **да** | тома, снимки, Elastic IP, остановленная вместо удалённой |
| **EC2 spot** (Франкфурт) | как on-demand | $0.039; $0.061 | $0.100 | диск | до отзыва, за 2 мин | нет | **да** | то же |
| **ECS Fargate** (Франкфурт) | 35–49 с, образ 3 ГБ, замер | $0.134 | $0.227 | нет состояния «остановлена» | нет; плановое снятие, за 7 дней | нет | **нет способа** | задача без выхода, образы ECR, логи |
| **Hetzner Cloud** | ~18 с, чужой замер | €0.0593 CCX13 (Хельсинки) | €0.0144 CX33; €0.0489 CPX32 | **полная цена** | нет | нет | **да** (вывод) | выключенный сервер, IPv4, тома, снимки |
| **Fly Machines** (Франкфурт) | до ~10–20 с создать, <1 с запустить | $0.144 | $0.212; shared $0.081 | $0.15/ГБ·мес | нет | нет; `auto_destroy` — только по выходу | **частично**: v1 с пустой v2 рядом | остановленные машины, тома, IPv4 |
| **Fly Sprites 2** (только Вирджиния) | 0.47 с (Sprites 1); 7.6 с в пачке | до $0.252 | до $0.329 | $0.02/ГБ·мес | нет | нет; есть предел трат на Sprite | **вероятно**, НП | спящие Sprites |
| **Cloudflare Containers** | 1–3 с; 0.65 с в замере | $0.076–0.220 | $0.077–0.365 | $0 | нет | нет; сон без активности до 6 ч | **вероятно**, НП | образы, Durable Object |
| **GKE Autopilot** (только цена Айовы) | 80–120 с, если нужен новый узел | $0.128 | $0.217 | нет | вытеснение; до 7 дней по аннотации | **да**, `activeDeadlineSeconds` | **да, документировано** | кластер $0.10/ч, PVC |
| **EKS** | <25 с до Node Ready (Auto Mode) | цена EC2 + $0.10/ч кластера | то же | узлы платятся | по узлу | **да**, `activeDeadlineSeconds` | да, через настройку узла | кластер, узлы, PVC |
| **E2B** | 0.45 с; 1.17 с в пачке | $0.230 | $0.331 | вычисления $0; диск НП | 1 ч Hobby, **24 ч Pro** ($150/мес) | **да**, `timeout` | **да** (по коду агента) | песочницы на паузе — хранятся вечно |
| **Daytona v2** | <90 мс заявлено; 0.61 с и 1.75 с в замерах | $0.231 | $0.332 | диск $0.000108/ГБ·ч | **24 ч Starter, 48 ч Team** | **да**, выключить нельзя | **вероятно**, НП | persistent на паузе, снимки |
| **Modal** (`runtime="vm"`) | 0.60 с; 0.67 с в пачке | $0.334 | $0.476 | нет состояния «остановлена» | **24 ч** | **да**, `timeout` | **да, документировано** | снимки (30 дней) |

Ссылки на каждое число — в таблицах провайдеров ниже.

### Что из этого следует

1. **cgroup v2 без оговорок** дают EC2, Hetzner, Modal VM и GKE с включённой настройкой. У E2B это видно по коду их агента, но не в документации.
2. **Fargate не подходит**: privileged запрещён, из capabilities можно добавить только `SYS_PTRACE`, документированного способа открыть cgroup нет.
3. **Fly Machines — ловушка**: обычная машина грузится с контроллерами cgroup v1, а v2 лежит в `/sys/fs/cgroup/unified` без контроллеров. По документации ядра `cgroup.kill` и `cgroup.freeze` — файлы ядра cgroup и контроллеров не требуют, но путь другой, а лимиты памяти через v2 не поставить. Нужна проверка на живой машине.
4. **Срок жизни с рождения на стороне платформы** есть только у E2B, Daytona, Modal и Kubernetes. У EC2, Fargate, Hetzner, Fly и Cloudflare нужен внешний уборщик по метке и возрасту.
5. **Сутки — потолок песочниц.** Дольше суток подряд живут только VM, Fly, Sprites, Cloudflare и поды.
6. **Дешевле всего** — Hetzner CX33: €0.0144/ч за 4/8/80 ГБ. Но страница помечает линию «not available», а выключенный сервер стоит как включённый.

### Кто что умеет в API

| провайдер | фильтр списка | повтор создания | ключ на один проект | предел трат останавливает |
|---|---|---|---|---|
| EC2 | теги | `ClientToken` | политика IAM по тегам | нет, действие Budgets с задержкой |
| Fargate | `startedBy`, `family`, кластер | `clientToken` | IAM | то же |
| Hetzner | `label_selector` | имя уникально в проекте | да | нет, только лимит числа ресурсов |
| Fly Machines | `metadata.{key}`, `region`, `state` | имя, поведение НП | да, токен приложения | нет, только письма |
| Sprites | `prefix` имени | имя → 409 | да, `name_prefix`, `max_sprites`, `ttl` | **да, на каждый Sprite** |
| Cloudflare | экземпляры приложения | один контейнер на объект | НП | для Containers нет |
| Kubernetes | `labelSelector` | имя → конфликт (НП) | RBAC (НП) | GCP — для части услуг; AWS — нет |
| E2B | `metadata`, `state` | нет | да | **да, на проект в месяц** |
| Daytona v2 | `labels`, `name_prefix`, `status`, время | `idempotency_key` | да | НП |
| Modal | `tags`, `app_id` | имя → `AlreadyExistsError` | да, по окружению | **да, на workspace** |

---

## AWS EC2 (on-demand и spot)

| поле | значение |
|---|---|
| Старт | Официальной цифры нет. Замер: от `RunInstances` до выполнения user data на Amazon Linux 2023 — в пределах 14 с, медиана, октябрь 2023 ([martysweet][ec2-launch]) |
| 2 vCPU/8 ГБ | Франкфурт: t3.large $0.0960, t3a.large $0.0864, t4g.large (ARM) $0.0768, m7a.large $0.13886 ([прайс AWS][ec2-fra]). Ирландия: t3.large $0.0912, m7a.large $0.1292 ([прайс AWS][ec2-irl]) |
| 4 vCPU/8 ГБ | c7a.xlarge: Франкфурт $0.23426 ([прайс][ec2-fra]); Ирландия $0.22024 — расчёт, удвоен c7a.large $0.11012 ([прайс][ec2-irl]) |
| Spot, снимок цены 22 дек. | Франкфурт: t3.large $0.0393, m7a.large $0.0612, c7a.xlarge $0.0999. Ирландия: t3.large $0.0354, m7a.large $0.0511, c7a.xlarge $0.1168 ([файл цен spot][spot-json]). Цена плавает |
| Диск | gp3, Франкфурт: $0.0952/ГБ·мес ([прайс EBS][ebs-json]); 40 ГБ ≈ $0.0052/ч (расчёт). Минимум 60 с ([EBS][ebs]) |
| IPv4 | $0.005/ч, занятый и простаивающий одинаково ([VPC][vpc]) |
| Трафик | Наружу 100 ГБ/мес бесплатно ([EC2 on-demand][ec2-od]); дальше цена для ЕС — НП |
| T3 сверх кредитов | $0.05 за vCPU-час в режиме Unlimited ([EC2 on-demand][ec2-od]): t3 под постоянной нагрузкой дороже ценника |
| Минимальная тарификация | По секундам, минимум 60 с на каждый запуск ([состояния][ec2-life]) |
| Простой | Остановленная: вычисления не платятся, тома EBS и Elastic IP платятся ([состояния][ec2-life]) |
| Предел жизни | У on-demand не заявлен; у spot — до отзыва |
| Диск при остановке | Корневой EBS сохраняется, instance store стирается ([состояния][ec2-life]). Предел размера gp3 — НП |
| Свой образ | AMI на снимках EBS: $0.054/ГБ·мес, Франкфурт ([прайс EBS][ebs-json]) |
| Сеть наружу | Порт 25 на публичные адреса закрыт, снимают по запросу ([квоты][ec2-limits]); иных блокировок на странице нет |
| **cgroup v2** | **Да.** Полная VM; Amazon Linux 2023 — cgroup v2 ([AL2023][al2023]) |
| Уничтожение | `TerminateInstances`: оплата прекращается с состояния `shutting-down` ([terminate][ec2-term]) |
| **Свой срок с рождения** | **Нет.** `InstanceInitiatedShutdownBehavior=terminate` удаляет машину, только если выключение начала её же ОС (`shutdown`, `poweroff`); по умолчанию — `stop`; `halt` не считается ([shutdown behavior][ec2-shutdown]). Снаружи: разовое расписание EventBridge Scheduler вызывает API AWS напрямую ([universal targets][sched]) и само удаляется после срабатывания ([удаление расписаний][sched-del]); что так вызывается `ec2:terminateInstances` — вывод |
| Что забывают | Том с `DeleteOnTermination=false`: сохранённый том платится дальше. По умолчанию корневой, созданный при запуске, удаляется; подключённый позже — остаётся ([тома][ec2-vol]). Также снимки AMI, Elastic IP, остановленные машины |
| Метки | Теги через `TagSpecifications` при запуске; нужно право `ec2:CreateTags` ([теги при создании][ec2-tagging]) |
| API | `RunInstances`, `DescribeInstances`, `TerminateInstances` |
| Фильтр списка | По тегам, `Name=tag:<ключ>` — синтаксис НП |
| Идемпотентность | `ClientToken` до 64 символов; те же параметры — тот же ответ, другие — `IdempotentParameterMismatch`. `TerminateInstances` идемпотентен сам ([идемпотентность][ec2-idem]) |
| Внезапная смерть | Spot: за 2 минуты, событие EventBridge и метаданные `spot/instance-action`; «best effort» ([spot][spot-notice]). On-demand: при отказе хоста машина с EBS назначается на остановку ([retire][ec2-retire]) |
| Ограничение ключа | IAM: создание — с условием `aws:RequestTag`, удаление — с `ec2:ResourceTag` ([ключи условий][ec2-iam]). `Describe*` по ресурсам не ограничивается: список видит весь аккаунт ([политики][ec2-describe]). Чисто — отдельный аккаунт |
| Предел трат | Жёсткого нет. Budgets может применить запрещающую политику или остановить названные машины ([budget actions][aws-budgets]) |

## AWS ECS Fargate

| поле | значение |
|---|---|
| Старт | Официальной цифры нет. Замер: 49 с, с ленивой загрузкой образа (SOCI) 35 с; образ ~3 ГБ, всего 3 запуска ([dev.to][fargate-start]) |
| Цена | Франкфурт: $0.04656 за vCPU-ч, $0.00511 за ГБ-ч; ARM $0.03725 и $0.00409 ([прайс][fg-fra]). Ирландия: $0.04048 и $0.004445 ([прайс][fg-irl]) |
| 2 vCPU/8 ГБ, расчёт | Франкфурт $0.1340, ARM $0.1072; Ирландия $0.1165 |
| 4 vCPU/8 ГБ, расчёт | Франкфурт $0.2271, ARM $0.1817; Ирландия $0.1975 |
| Fargate Spot, расчёт | Франкфурт: 2/8 ≈ $0.046, 4/8 ≈ $0.077 ([файл цен][fg-spot]; AWS точность файла не гарантирует, метка версии — 2019) |
| Диск | 20 ГБ включено ([Fargate][fg-price]); сверх — $0.000132/ГБ·ч, Франкфурт ([прайс][fg-fra]); максимум 200 ГиБ, образ занимает то же место ([storage][fg-storage]) |
| IPv4 | Публичный адрес платится отдельно ([Fargate][fg-price]), $0.005/ч ([VPC][vpc]). Без него — NAT |
| Минимальная тарификация | По секундам, минимум 1 минута ([Fargate][fg-price]) |
| Простой | Состояния «остановлена» нет: `StopTask` завершает задачу |
| Предел жизни | Не заявлен, но AWS снимает задачи при смене ревизии платформы: по умолчанию через 7 дней после извещения, можно 14; отказаться нельзя; одиночную задачу не заменяют ([retirement][fg-retire]) |
| Диск при остановке | Временный. Можно подключить EBS с `terminationPolicy.deleteOnTermination` ([RunTask][runtask]) |
| Свой образ | Образ контейнера; ECR $0.10/ГБ·мес, пример для США ([ECR][ecr]) |
| Сеть наружу | Через VPC; нужен публичный адрес или NAT ([сеть][fg-tasks]) |
| **cgroup v2** | **Документированного способа нет.** Privileged недоступен, `CAP_SYS_ADMIN` закрыт ([безопасность][fg-sec]); `privileged` и `dockerSecurityOptions` не действуют, добавить можно только `CAP_SYS_PTRACE` ([отличия Fargate][fg-tasks]). Что `/sys/fs/cgroup` там именно только для чтения — НП |
| Уничтожение | `StopTask`: SIGTERM, через 30 с SIGKILL ([StopTask][stoptask]) |
| **Свой срок с рождения** | **Нет.** Конец — выход процесса, `StopTask` или расписание снаружи |
| Что забывают | Задачу, чей процесс не вышел; образы ECR; логи CloudWatch; тома EBS без удаления |
| Метки и API | `RunTask` (`tags`, `startedBy`), `DescribeTasks`, `ListTasks`, `StopTask` |
| Фильтр списка | `startedBy` (только один, без других фильтров), `family`, `desiredStatus`, кластер ([ListTasks][listtasks]). По тегам — нет |
| Идемпотентность | `clientToken` до 64 символов; иначе `ConflictException` с ARN существующих задач ([RunTask][runtask]) |
| Внезапная смерть | Spot: SIGTERM и событие за 2 минуты; `stopTimeout` до 120 с ([Fargate Spot][fg-spot-doc]) |
| Ключ и траты | Как у EC2: IAM и Budgets |

## Hetzner Cloud

Цены менялись трижды за год: повышение 1 апреля ([пресс-релиз][hz-apr]), повышение 15 июня ([пресс-релиз][hz-jun]), Хельсинки минус 15 % для CPX и CCX с 10 ноября ([пресс-релиз][hz-hel]). В таблице — цены со страниц Hetzner, **с IPv4, без НДС**.

| тип | vCPU/ГБ/диск | час | предел в месяц | источник |
|---|---|---|---|---|
| CX33, общий x86 | 4/8/80 | €0.0144 | €8.99 | [Cost-Optimized][hz-cost] |
| CAX21, общий ARM | 4/8/80 | €0.0176 | €10.99 | [Cost-Optimized][hz-cost] |
| CPX32, общий AMD | 4/8/160 | от €0.0489 (Хельсинки) | €30.49 Хельсинки, €35.99 Германия | [Regular Performance][hz-reg] |
| CCX13, выделенные | 2/8/80 | от €0.0593 (Хельсинки) | €36.99 Хельсинки, €43.49 Нюрнберг | [General Purpose][hz-gen] |

Часовые цены для Германии без IPv4 — у стороннего трекера: CPX32 €0.0569, CCX13 €0.0689 ([CloudTally, 10 ноября][hz-tally]).

**Наличие.** Страница Cost-Optimized помечает все типы CX и CAX как «not available» ([страница][hz-cost]); трекер пишет «limited» ([CloudTally][hz-tally]). Та же надпись есть на страницах CPX и CCX, но там она может быть скрытым текстом вёрстки. Перед выбором смотреть `locations.available` у типа сервера в API — это индикатор, а не гарантия ([changelog][hz-changelog]).

| поле | значение |
|---|---|
| Старт | Официальной цифры нет. Замер: 18 с от вызова API до SSH, 50 запусков, тип и образ не названы ([myunix][hz-start]) |
| Диск | В цене сервера. Том: 10 ГБ – 10 ТБ ([volumes][hz-vol]), €0.0572/ГБ·мес ([CloudTally][hz-tally]; у Hetzner — НП) |
| IPv4 | €0.50/мес или €0.0008/ч; IPv6 бесплатно; можно без IPv4 ([Primary IP][hz-ip]) |
| Трафик | 20 ТБ в ЕС у перечисленных типов; сверх — €1/ТБ ([страница][hz-reg]). Платится только исходящий ([billing][hz-bill]) |
| Минимальная тарификация | **Полный час**, всегда вверх ([billing][hz-bill]) |
| Простой | **Полная цена**: «until you delete them, independent of their state» ([billing][hz-bill]) |
| Предел жизни | Не заявлен |
| Диск при остановке | Сохраняется вместе с выключенным сервером, сервер платится |
| Свой образ | Снимок сервера как образ нового ([создание сервера][hz-create]); €0.0143/ГБ·мес ([Hetzner][hz-gen]). Загрузки своего образа документация не описывает. Настройка — cloud-init `user_data`, до 32 КиБ ([API][hz-api]) |
| Сеть наружу | Порты 25 и 465 закрыты, 587 открыт ([FAQ][hz-faq]) |
| **cgroup v2** | **Да, вывод:** полная VM с root. Версия зависит от дистрибутива; страницы Hetzner об этом нет |
| Уничтожение | `DELETE /servers/{id}` — сразу. Тома, Primary IP и Floating IP при этом **отсоединяются** ([API][hz-api]) |
| **Свой срок с рождения** | **Нет:** в прочитанной части API и в списке изменений не найден. Нужен свой уборщик |
| Что забывают | Выключенный сервер; Primary IPv4 без `auto_delete` — остаётся и платится ([Primary IP FAQ][hz-ipfaq]); тома; снимки — сами не удаляются ([снимки][hz-snap]) |
| Метки и API | `labels`; `POST /servers`, `GET /servers/{id}`, `GET /servers`, `DELETE /servers/{id}` |
| Фильтр списка | `label_selector`: `k=v`, `k in (…)`, `!k` ([API][hz-api]) |
| Идемпотентность | Ключа нет. Имя уникально в проекте; нарушение уникальности — 409 `uniqueness_error` ([API][hz-api]) |
| Внезапная смерть | Предупреждение — НП |
| Ограничение ключа | Токен привязан к проекту ([API][hz-api]); права Read или Read & Write ([токены][hz-token]). До 20 проектов на аккаунт ([FAQ][hz-gfaq]) |
| Предел трат | Нет. Ограничено число ресурсов на аккаунт ([FAQ][hz-gfaq]) |
| Частота запросов | 3600 в час на проект ([API][hz-api]) |

## Fly Machines

| поле | значение |
|---|---|
| Старт | Официально: запуск остановленной — «well under a second»; создание — «maybe low double digit seconds» ([overview][fly-over]). Независимый замер — НП |
| 2 vCPU/8 ГБ | performance-2x: Вирджиния $0.125/ч, Франкфурт **$0.144/ч** — расчёт: $66/мес за 4 ГБ, +$6/ГБ·мес, множитель 1.154 ([цены][fly-price]). shared-cpu-2x 8 ГБ не берёт: максимум 4 ГБ ([размеры][fly-size]) |
| 4 vCPU/8 ГБ | performance-4x: Вирджиния $0.1833/ч ([цены][fly-price]), Франкфурт **$0.212/ч** (расчёт). shared-cpu-4x: Франкфурт **$0.081/ч** (расчёт) |
| Диск | rootfs до 50 ГБ, поле помечено beta ([OpenAPI][fly-api]); том $0.15/ГБ·мес ([цены][fly-price-docs]). Платится ли увеличенный rootfs у работающей машины — НП |
| IPv4 | Выделенный $2/мес ([цены][fly-price-docs]); для одного исходящего трафика не нужен (вывод) |
| Трафик | Наружу $0.02/ГБ, Европа и Северная Америка ([цены][fly-price-docs]) |
| Минимальная тарификация | По секундам, пока работает ([цены][fly-price-docs]); минимума на странице нет |
| Простой | Остановленная: $0.15/ГБ·мес за rootfs ([цены][fly-price-docs]) |
| Предел жизни | Не заявлен |
| Диск при остановке | По умолчанию rootfs сбрасывается (`persist: never`); `restart` и `always` сохраняют ([OpenAPI][fly-api]) |
| Свой образ | Образ OCI; цена хранения в реестре Fly — НП |
| Сеть наружу | Список закрытых портов — НП |
| **cgroup v2** | **Частично, без официального подтверждения.** Вывод `mount` с обычной машины (ноябрь 2025): контроллеры на v1, v2 — в `/sys/fs/cgroup/unified` с записью; попытка отключить v1 роняла машину ([форум][fly-podman]). Поддержка 10 ноября 2026 на вопрос про дочерние группы, заморозку и `cgroup.kill`: «I would think everything except XFS would work», советует проверить ([форум][fly-cg]). `cgroup.kill` и `cgroup.freeze` — файлы ядра cgroup, v2 монтируется рядом с v1 ([ядро][kernel-cg]); что контроллеры им не нужны — вывод |
| Уничтожение | `DELETE …/machines/{id}`, работающую — `?force=true` ([API][fly-res]) |
| **Свой срок с рождения** | **Нет.** `auto_destroy` удаляет машину, когда её процесс завершился ([OpenAPI][fly-api]). Политику `restart` задавать явно `no`: по умолчанию при сбое перезапускает ([restart][fly-restart]) |
| Что забывают | Остановленные машины; тома («billed hourly, whether or not your machine is running»); выделенные IPv4 ([cost management][fly-cost]) |
| Метки и API | `config.metadata`; `POST`, `GET`, `DELETE` на `/v1/apps/{app}/machines[/{id}]` |
| Фильтр списка | `metadata.{key}`, `region`, `state` ([OpenAPI][fly-api]) |
| Идемпотентность | Ключа нет. `name` уникально ([API][fly-res]); ответ на повтор — НП. Удвоения не будет, если вести одно приложение на сессию (вывод) |
| Внезапная смерть | Обычно узнаёшь по факту: при отказе хоста машина может лежать «an hour, or a day»; извещение — в панели ([host unavailable][fly-host]) |
| Ограничение ключа | Токен на одно приложение; срок по умолчанию — **20 лет**, задавать `--expiry` ([токены][fly-tok]) |
| Предел трат | «There's no cap»; есть письма на 90 % и 100 % ([cost management][fly-cost]). Предоплаченный Agent Plan останавливает машины, но до 3 штук и без performance ([цены][fly-price]) |

## Fly Sprites 2

| поле | значение |
|---|---|
| Старт | Официальной цифры нет. Замеры: 0.47 с для Sprites 1 ([AIMultiple][aim]), 7.56 с в пачке ([ComputeSDK][csdk]) |
| Цена | По факту расхода: $0.0385 за CPU-ч, $0.021875 за ГБ-ч памяти ([Sprites][spr]) |
| 2/8 и 4/8, расчёт | При полной загрузке: $0.252 и $0.329 в час; простаивающая сессия дешевле: память выше 16 ГБ платится по резерву, ниже — по факту ([Sprites][spr]) |
| Диск | Работает — $0.000683/ГБ·ч, хранится — $0.000027/ГБ·ч ([Sprites][spr]). Постоянный: 100 ГБ по умолчанию, до 1 ТБ; временный: 20 ГБ, до 100 ГБ ([диски][spr-disk]) |
| IPv4 и трафик | Трафик «isn't metered today» ([Sprites][spr]) |
| Простой | Спящий — только хранение ([обзор][spr-docs]) |
| **Засыпание** | **Через 30 с** без активности. Фоновые процессы и сервисы не держат, держат входящие соединения, `exec` и аренда keep-awake до часа. Нашей сессии нужен `auto_idle: false` ([сон][spr-life], [создание][spr-create]) |
| Предел жизни | Не заявлен |
| Свой образ | Образ OCI с тегом или дайджестом, `linux/amd64` ([создание][spr-create]) |
| Регион | Только Вирджиния; условия ЕС и SOC 2 пока не покрывают ([Sprites][spr]) |
| Сеть наружу | Правила по хосту, пути и методу ([Sprites][spr]) |
| **cgroup v2** | **Вероятно, НП.** Своя VM, полный systemd и Docker ([Sprites][spr]); о cgroup документация молчит |
| Уничтожение | `DELETE /v1/sprites/{name}` вместе с диском ([удаление][spr-del]) |
| **Свой срок с рождения** | **Нет** в документации. Есть предел трат в месяц на один Sprite: проверка раз в ~5 минут, холодная остановка, диск остаётся ([spend limits][spr-spend]) |
| Что забывают | Спящие Sprites и их диски |
| Метки и API | `labels` до 64; `POST /v1/sprites`, `GET /v1/sprites`, `DELETE /v1/sprites/{name}`; заголовок `Sprites-Api-Version: 2026-12-01` |
| Фильтр списка | Только `prefix` имени; метки фильтровать у себя ([список][spr-list]) |
| Идемпотентность | Ключа нет; занятое имя — 409 `already_exists` ([создание][spr-create]) |
| Внезапная смерть | НП |
| Ограничение ключа | Дочерний токен: `name_prefix`, набор действий, `max_sprites` за всю жизнь, `ttl` до года ([токены][spr-tok]) — точнее всех в списке |

## Cloudflare Containers

| поле | значение |
|---|---|
| Старт | Официально: «often 1–3 second» ([FAQ][cf-faq]). В пачке из 100: медиана 648 мс, P99 1129 мс ([блог, данные ComputeSDK][cf-blog]) |
| Цена | Память $0.0000025/ГиБ·с, диск $0.00000007/ГБ·с — по заказанному; CPU $0.00002/vCPU·с — **только по факту** ([цены][cf-price]). Нужен Workers Paid, $5/мес |
| 2 vCPU/8 ГиБ, standard-3, диск 16 ГБ | $0.076/ч без нагрузки, $0.220/ч при полной (расчёт) |
| 4 vCPU/8 ГиБ, свой размер, диск 20 ГБ | $0.077 и $0.365/ч (расчёт). Предел экземпляра: 8 vCPU, 24 ГиБ, диск 40 ГБ ([лимиты][cf-lim]) |
| Прочее | Worker и Durable Object — отдельно ([цены][cf-price]): объект под сессию живёт всё её время |
| Трафик | 1 ТБ/мес включено, дальше $0.025/ГБ, Северная Америка и Европа ([цены][cf-price]). IPv4 — не продаётся |
| Минимальная тарификация | Шаг 10 мс ([цены][cf-price]) |
| Простой | После сна не платится ([цены][cf-price]) |
| Предел жизни | «does not stop a container instance after a fixed maximum runtime»; обещания времени работы нет ([FAQ][cf-faq]) |
| Диск при остановке | **Теряется.** Снимки: до 20 ГБ, 30 дней ([лимиты][cf-lim]), бесплатны в бете ([цены][cf-price]) |
| Свой образ | Реестр Cloudflare, 50 ГБ на аккаунт ([лимиты][cf-lim]); цена хранения — НП |
| Сеть наружу | При `enableInternet: true` — любой хост ([трафик][cf-out]); по умолчанию `false` ([класс][cf-class]) |
| **cgroup v2** | **Вероятно, НП.** Экземпляр — microVM со своим ядром ([архитектура][cf-arch]); Docker в Docker с root-демоном поддержан ([FAQ][cf-faq]) и берёт драйвер `cgroupfs` ([issue 662][cf-662]) — значит, запись есть (вывод). Официального слова нет |
| Уничтожение | `ctx.container.destroy()` сразу; мягко — `signal(15)` и ожидание `monitor()` ([API][cf-do]) |
| **Свой срок с рождения** | **Нет.** `setInactivityTimeout()` — до 6 ч. Если не задать, контейнер гасится вскоре после того, как затих Durable Object ([класс][cf-class]) — долгой сессии это помеха |
| Что забывают | Образы в реестре; работающий Durable Object |
| Метки и API | `labels` при `start()`: 10 штук, имя до 16 байт, значение до 64, видны через `inspect()` ([API][cf-do]). Внешнего API «создать контейнер» нет: запуск — из своего Worker через Durable Object |
| Список | `wrangler containers instances <APPLICATION_ID>` ([команды][cf-wr]); фильтр по меткам — НП |
| Идемпотентность | Один контейнер на Durable Object; `start()` у работающего бросает ошибку ([класс][cf-class]) |
| Внезапная смерть | Выкладка: SIGTERM и до 15 минут ([rollouts][cf-roll]). Обслуживание хоста: SIGTERM, срок не назван ([архитектура][cf-arch]) |
| Предел трат | Жёсткие пределы — для Workers и Durable Objects ([changelog][cf-spend]); для Containers не найдены, есть оповещения |
| Зрелость | Политика `durable_object` (снимки, образ на экземпляр) — открытая бета, прежняя `default` объявлена устаревшей ([политики][cf-pol]) |

## Kubernetes: под как единица

| поле | GKE Autopilot | EKS |
|---|---|---|
| Старт | Новый узел — «approximately 80 to 120 seconds» ([capacity][gke-cap]); на готовом узле — НП | Auto Mode: Node Ready быстрее 25 с на большинстве типов ([блог AWS][eks-auto]) |
| Цена | **Айова**: $0.0445 за vCPU-ч, $0.0049225 за ГиБ-ч ([цены][gke-price]). Франкфурт — НП | Узлы EC2 по их цене; Auto Mode добавляет ~12 % в примерах страницы ([EKS][eks-price]) |
| 2/8 и 4/8 | $0.128 и $0.217/ч, Айова (расчёт) | Как EC2 |
| Кластер | $0.10/ч; кредит $74.40/мес покрывает один ([цены][gke-price]) | $0.10/ч; на старой версии Kubernetes — $0.60 ([EKS][eks-price]) |
| Минимальная тарификация | По секундам, без минимума; по **запрошенному** ([цены][gke-price]) | Как EC2, 1 минута |
| Диск | $0.0001389/ГиБ·ч, Айова ([цены][gke-price]). Обычные классы — **до 10 ГиБ на под**; класс Performance больше; иначе generic ephemeral volume ([ресурсы][gke-res]) | Диск узла |
| Простой | Остановленного пода не бывает | Узел без подов платится |
| Предел жизни | Не заявлен, но под вытесняют при обновлении и сжатии. `cluster-autoscaler.kubernetes.io/safe-to-evict: "false"` — до 7 дней, без гарантии ([extended][gke-ext]) | По узлу |
| **cgroup v2** | **Да, документировано**: `writableCgroups.enabled: true` в конфиге containerd; версия от 1.34.1-gke.2541000; Autopilot и Standard; у пода аннотация и nodeSelector `node.gke.io/enable-writable-cgroups: "true"`; QoS Guaranteed ([writable cgroups][gke-cg]). Privileged в Autopilot закрыт ([безопасность][gke-sec]) | Через настройку узла: свой TOML containerd в `NodeConfig` ([nodeadm][eks-nodeadm]) с `cgroup_writable = true`. Готового примера от AWS нет — НП. Bottlerocket: PR открыт, не слит ([PR 890][br-890]). Под на Fargate — нет |

Общее для Kubernetes:

| поле | значение |
|---|---|
| cgroup по умолчанию | У непривилегированного контейнера на v2 `/sys/fs/cgroup` — только для чтения ([containerd 10924][ctd-10924]) |
| Как открыть | containerd: `cgroup_writable` для runtime handler ([PR 11131][ctd-11131]), по данным поиска — с 2.1. Kubernetes: `securityContext.cgroupOptions.mountMode: ReadWrite`, **alpha в 1.38** ([KEP-5474][kep]). Docker 28+: `--security-opt writable-cgroups=true` ([moby 48828][moby]) |
| **Свой срок с рождения** | **Да.** `activeDeadlineSeconds` у Job: все его поды завершаются, статус `DeadlineExceeded`; такое же поле есть у пода. `ttlSecondsAfterFinished` убирает законченный Job. Приостановка Job сбрасывает отсчёт ([Job][k8s-job]) |
| Метки и список | `labels`; `?labelSelector=…` ([labels][k8s-labels]) |
| API | `POST`, `GET`, `DELETE` на `/apis/batch/v1/namespaces/{ns}/jobs` или `/api/v1/namespaces/{ns}/pods` |
| Идемпотентность | По имени объекта: повтор даёт конфликт — общеизвестно, на странице не искали (НП) |
| Что забывают | Кластер; узлы EKS; PersistentVolume; Job без `ttlSecondsAfterFinished` |
| Предел трат | GCP: обычный бюджет только оповещает; spend cap на проект останавливает, но лишь для поддержанных услуг ([budgets][gcp-bud]); входит ли GKE — НП. AWS — как у EC2 |

## E2B

| поле | значение |
|---|---|
| Старт | Замеры: медиана 0.45 с, P90 0.53 с ([AIMultiple][aim]); в пачке 1.17 с ([ComputeSDK][csdk]) |
| Цена | $0.000014 за vCPU-с, $0.0000045 за ГиБ-с ([цены][e2b-price]) |
| 2/8 и 4/8, расчёт | $0.230 и $0.331 в час |
| Тариф | Hobby $0 — сессия до 1 ч; Pro **$150/мес** — до 24 ч, 100 одновременных ([цены][e2b-price]) |
| Диск | Бесплатно: 10 ГиБ Hobby, 20 ГиБ Pro; увеличивается до 25 и 50 ГиБ ([billing][e2b-bill]) |
| IPv4 и трафик | Цена не указана — НП |
| Минимальная тарификация | По секундам ([billing][e2b-bill]) |
| Простой | На паузе вычисления не платятся ([billing][e2b-bill]); платится ли хранение — страница не говорит |
| Предел жизни | 24 ч подряд на Pro; пауза и возобновление сбрасывают отсчёт ([persistence][e2b-pers]) |
| Диск при остановке | Пауза хранит диск и память; ~4 с на 1 ГиБ памяти (8 ГиБ ≈ 32 с), возобновление ~1 с ([persistence][e2b-pers]) |
| Свой образ | Шаблон через SDK или CLI; за хранение плата не указана, «may be introduced in the future» ([шаблоны][e2b-tpl]) |
| Сеть наружу | Открыта; до 1500 исходящих TCP; списки разрешений и запретов ([сеть][e2b-net]). Закрытые порты не названы |
| **cgroup v2** | **Да, по исходному коду:** агент E2B внутри песочницы создаёт группы в `/sys/fs/cgroup`, требует cgroup2 и пишет `cgroup.freeze` ([cgroup2.go][e2b-cg]). `sudo` и Docker работают ([Docker][e2b-docker]). В документации о cgroup ничего. Наши группы будут жить рядом с группами агента |
| Уничтожение | `sandbox.kill()` ([sandbox][e2b-sbx]) |
| **Свой срок с рождения** | **Да.** `timeout` при создании, в API по умолчанию **15 с** ([создание][e2b-create]); по истечении — `kill`, пауза только по выбору ([persistence][e2b-pers]). `setTimeout` начинает отсчёт заново ([sandbox][e2b-sbx]) |
| Что забывают | Песочницы на паузе: хранятся бессрочно. Можно задать автоудаление, от 1 часа ([persistence][e2b-pers]) |
| Метки и API | `metadata`; `POST /v2/sandboxes`, `GET /v2/sandboxes`; версии без `/v2` устарели ([создание][e2b-create], [список][e2b-list]) |
| Фильтр списка | `metadata` и `state` (`running`, `paused`), страницы по 100 ([список][e2b-list]) |
| Идемпотентность | Не документирована ([создание][e2b-create]): повтор может создать вторую; искать по своей метке до повтора |
| Внезапная смерть | НП |
| Ограничение ключа | Ключ — ровно на один проект ([проекты][e2b-proj]) |
| Предел трат | **Месячный предел на проект**; по достижении проект блокируется ([billing][e2b-bill]) |

## Daytona

Сейчас две версии: v0 (`daytona.io/docs`, контейнеры и VM) и **v2** (`daytona.com/docs`, только VM). Ниже — v2. У v0 обычная песочница ограничена 4 vCPU, 8 ГиБ и **диском 10 ГиБ** ([v0][day-v0]) — под наш диск не подходит.

| поле | значение |
|---|---|
| Старт | Официально: «under 90 ms» ([главная][day-home]). Замеры: медиана 0.61 с ([AIMultiple][aim]), в пачке 1.75 с ([ComputeSDK][csdk]) |
| Цена | По **ядрам**, 1 ядро = 2 vCPU: $0.101 за ядро-ч (Zen 3, Ice Lake), $0.168 (Zen 4), $0.235 (Zen 5); память $0.0162/ГиБ·ч. Выбор региона — ×1.15–2 ([цены][day-price]) |
| 2/8 и 4/8, расчёт | $0.231 и $0.332 в час, самые дешёвые ядра, без выбора региона |
| Осторожно | Платится большее из гарантии и расхода ([billing][day-bill]); предел CPU по умолчанию — **16 ядер** ([ядра][day-cpu]). Без `cpu_max` нагрузка раздует счёт |
| Диск | Временный — бесплатно; постоянный $0.000108/ГиБ·ч ([цены][day-price]). До 512 ГиБ на Starter ([лимиты][day-lim]) |
| Минимальная тарификация | По секундам ([цены][day-price]) |
| Простой | Остановленная или на паузе: только постоянный диск и сохранённая память ([billing][day-bill]) |
| Предел жизни | 24 ч Starter, 48 ч Team ([лимиты][day-lim]). Срок можно передвинуть: новый считается «from now»; общего предела на число сдвигов страница не называет ([lifecycle][day-life]) |
| Диск при остановке | По умолчанию песочница **временная**: остановить нельзя, только удалить. `persistent` — выбор при создании ([persistence][day-pers]) |
| Свой образ | Любой образ ([главная][day-home]); хранение $0.000108/ГиБ·ч ([цены][day-price]) |
| Сеть наружу | По умолчанию открыта ([сеть][day-net]); закрытые порты не названы |
| **cgroup v2** | **Вероятно, НП.** Firecracker со своим ядром 6.18 ([песочницы][day-sbx]), внутри — Docker Engine от root ([Docker][day-docker]). О cgroup документация молчит |
| Уничтожение | `DELETE /sandboxes/{id}`, асинхронно ([API][day-api]) |
| **Свой срок с рождения** | **Да, и выключить его нельзя.** По умолчанию 300 с, от 1 с до 24 ч, по часам, активность не продлевает. Временная удаляется, постоянная Linux — по умолчанию пауза ([lifecycle][day-life]) |
| Что забывают | Постоянные на паузе; снимки и образы, снятые с удалённой песочницы ([billing][day-bill]) |
| Метки и API | `labels`; `POST /sandboxes`, `GET /sandboxes/{id}`, `GET /sandboxes/search`, `DELETE /sandboxes/{id}` ([API][day-api]) |
| Фильтр списка | `labels`, `name_prefix`, `status`, время создания ([API][day-api]) |
| Идемпотентность | **`idempotency_key`** в теле ([API][day-api]). Имена не уникальны ([метаданные][day-meta]) |
| Внезапная смерть | Spot: предупреждение не описано, «plan for a reclaim at any time» ([preemption][day-pre]). При отказе хоста временная песочница теряется ([persistence][day-pers]) |
| Ограничение ключа | Ключ — на один проект, права по видам, срок по желанию ([ключи][day-keys]) |
| Предел трат | Жёсткий предел — НП; есть оповещения о балансе ([billing][day-bill]) |

## Modal Sandboxes

| поле | значение |
|---|---|
| Старт | Официальной цифры нет. Замеры: медиана 0.60 с ([AIMultiple][aim]), в пачке 0.67 с ([ComputeSDK][csdk]). Каким `runtime` мерили — не сказано |
| Цена | По **физическим ядрам**, 1 ядро = 2 vCPU: $0.00003942 за ядро-с, $0.00000667 за ГиБ-с; платится большее из запроса и расхода ([цены][mod-price]) |
| 2/8 и 4/8, расчёт | $0.334 и $0.476 в час при полном запросе. Выбор региона — ×1.15–1.75 ([цены][mod-price]). Отличается ли цена у VM — НП |
| Диск | 512 ГиБ по умолчанию, до 3 ТиБ; запрос диска поднимает оплачиваемую память 20:1 ([ресурсы][mod-res]). Что это верно и для песочниц — НП |
| Трафик | 1 ТиБ/мес на Starter, дальше $0.04/ГиБ ([цены][mod-price]). IPv4 не продаётся |
| Простой | Остановленной песочницы нет; состояние — снимком |
| Предел жизни | **24 ч** ([lifecycle][mod-life]) |
| Диск при остановке | Теряется, если не сделать снимок. Снимок диска хранится 30 дней по умолчанию; памяти (alpha) — 7 дней, песочница при этом завершается ([снимки][mod-snap]). Цена хранения — НП |
| Свой образ | Modal Image; цена хранения — НП |
| Сеть наружу | Любой публичный адрес; частные диапазоны закрыты ([сеть][mod-net]) |
| **cgroup v2** | **Да, при `runtime="vm"`:** рекомендован для «managing resources with nested cgroups», своё ядро Linux ([VM][mod-vm]). `runtime` задавать явно: иначе выбирает Modal, и может быть gVisor ([runtime][mod-rt]) |
| Уничтожение | `sb.terminate()` ([справка][mod-ref]) |
| **Свой срок с рождения** | **Да.** `timeout`, по умолчанию 300 с; рядом `idle_timeout` ([справка][mod-ref]) |
| Что забывают | Снимки. Списка снимков в API нет — id хранить самим ([снимки][mod-snap]) |
| Метки и API | `tags`: до 10 на песочницу ([guide][mod-guide]); `Sandbox.create`, `Sandbox.list`, `terminate` — через SDK |
| Фильтр списка | `Sandbox.list(app_id=…, tags=…)` ([справка][mod-ref]) |
| Идемпотентность | `name` уникально среди работающих в приложении; повтор — `AlreadyExistsError` ([guide][mod-guide]) |
| Внезапная смерть | Вытесняют только песочницы с GPU; есть причина `platform_error` ([lifecycle][mod-life]) |
| Ограничение ключа | Service User с ролью на отдельные окружения ([service users][mod-su]) |
| Предел трат | **Да:** бюджет workspace — «hard outer cap»; при достижении spend limit работа останавливается ([budgets][mod-bud]). Бюджет на окружение — с тарифа Team, $250/мес ([цены][mod-price]) |

---

## Не подтверждено

**Проверить на живой машине до решения**

- **cgroup:** Fly Machines (путь v2, `cgroup.kill`, `cgroup.freeze`), Sprites, Cloudflare, Daytona v2 — документации нет. E2B — видно по коду, но не обещано. Hetzner — вывод из «полная VM».
- **Fargate:** что `/sys/fs/cgroup` именно только для чтения, на странице AWS не сказано; сказано лишь, что privileged и нужные capabilities закрыты.
- **EKS:** пример `cgroup_writable` через nodeadm не опубликован; версия containerd в образе узла не проверена. Вышла ли Kubernetes 1.38 и где она доступна — не проверено.

**Цены**

- GKE Autopilot во Франкфурте: страница отдала только Айову.
- Цена исходящего трафика AWS для ЕС сверх 100 ГБ.
- c7a.xlarge в Ирландии — расчёт по c7a.large.
- Fly Франкфурт — расчёт по множителю 1.154. Плата за увеличенный rootfs работающей машины и за хранение образов.
- Hetzner: цена тома и часовые цены для Германии — только у стороннего трекера.
- E2B: хранение на паузе, трафик. Modal: хранение снимков и образов, цена VM против gVisor, правило диска для песочниц. Cloudflare: хранение образов.
- Fargate Spot — файл, точность которого AWS не гарантирует.

**Поведение**

- Официальной цифры старта нет у EC2, Fargate, Hetzner, E2B, Modal и Sprites. Замеры песочниц сделаны из США, 2 vCPU и 4 ГиБ у AIMultiple; замеры EC2 (2023) и Hetzner старые или без описания.
- Наличие Hetzner CX и CAX на сегодня.
- Hetzner: значение `auto_delete` у адреса, созданного вместе с сервером; предупреждение о смерти хоста; срок жизни не найден, но спецификация прочитана не целиком.
- Fly: ответ на повтор имени машины, закрытые исходящие порты.
- Предупреждение о внезапной смерти у E2B и Sprites; предел трат у Daytona.
- Фильтр экземпляров Cloudflare по меткам; область токена API под Containers.
- Kubernetes: ответ на повтор имени и права RBAC — общеизвестное, страницы не открывали. EC2: синтаксис фильтра `tag:` — то же.

**Как читали.** Страницы читались через извлечение текста, большие прайсы AWS и спецификация Hetzner — кусками. Семь страниц сами не открывались, их содержание — из выдачи поиска: пресс-релизы Hetzner за июнь и ноябрь, блог EKS Auto Mode, две страницы IAM для EC2 (теги при создании, ключи условий), changelog пределов трат Cloudflare, containerd PR 11131. Перед тем как число войдёт в решение, стоит открыть ссылку глазами.

[ec2-launch]: https://www.martysweet.co.uk/ec2-launch-times/
[ec2-fra]: https://b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/ec2/USD/current/ec2-ondemand-without-sec-sel/EU%20(Frankfurt)/Linux/index.json
[ec2-irl]: https://b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/ec2/USD/current/ec2-ondemand-without-sec-sel/EU%20(Ireland)/Linux/index.json
[spot-json]: https://website.spot.ec2.aws.a2z.com/spot.json
[ebs-json]: https://b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/ec2/USD/current/ebs.json
[ebs]: https://aws.amazon.com/ebs/pricing/
[vpc]: https://aws.amazon.com/vpc/pricing/
[ec2-od]: https://aws.amazon.com/ec2/pricing/on-demand/
[ec2-life]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-lifecycle.html
[ec2-limits]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-resource-limits.html
[al2023]: https://docs.aws.amazon.com/linux/al2023/ug/cgroupv2.html
[ec2-term]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/terminating-instances.html
[ec2-shutdown]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Using_ChangingInstanceInitiatedShutdownBehavior.html
[sched]: https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-targets-universal.html
[sched-del]: https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-schedule-delete.html
[ec2-vol]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/preserving-volumes-on-termination.html
[ec2-tagging]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/supported-iam-actions-tagging.html
[ec2-idem]: https://docs.aws.amazon.com/ec2/latest/devguide/ec2-api-idempotency.html
[spot-notice]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-instance-termination-notices.html
[ec2-retire]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/schedevents_actions_retire.html
[ec2-iam]: https://docs.aws.amazon.com/service-authorization/latest/reference/list_ec2.html
[ec2-describe]: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/iam-policies-ec2-console.html
[aws-budgets]: https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html
[fargate-start]: https://dev.to/aws-builders/defeating-the-fargate-cold-start-chaos-with-soci-43l9
[fg-fra]: https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonECS/current/eu-central-1/index.csv
[fg-irl]: https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonECS/current/eu-west-1/index.csv
[fg-spot]: https://dftu77xade0tc.cloudfront.net/fargate-spot-prices.json
[fg-price]: https://aws.amazon.com/fargate/pricing/
[fg-storage]: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-task-storage.html
[fg-retire]: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-maintenance.html
[fg-tasks]: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-tasks-services.html
[fg-sec]: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-security-considerations.html
[fg-spot-doc]: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-capacity-providers.html
[runtask]: https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_RunTask.html
[stoptask]: https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_StopTask.html
[listtasks]: https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_ListTasks.html
[ecr]: https://aws.amazon.com/ecr/pricing/
[hz-apr]: https://www.hetzner.com/pressroom/statement-price-adjustment/
[hz-jun]: https://www.hetzner.com/pressroom/standardization-and-price-adjustment-of-our-server-products/
[hz-hel]: https://www.hetzner.com/pressroom/price-reduction-cloud-servers-in-helsinki-now-15-percent-cheaper/
[hz-cost]: https://www.hetzner.com/cloud/cost-optimized/
[hz-reg]: https://www.hetzner.com/cloud/regular-performance/
[hz-gen]: https://www.hetzner.com/cloud/general-purpose/
[hz-tally]: https://cloudtally.eu/hetzner-cloud-prices
[hz-changelog]: https://docs.hetzner.cloud/changelog
[hz-start]: https://myunix.org/cloud/hetzner-cloud-review-2025/
[hz-vol]: https://docs.hetzner.com/cloud/volumes/overview/
[hz-ip]: https://docs.hetzner.com/cloud/servers/primary-ips/overview/
[hz-ipfaq]: https://docs.hetzner.com/cloud/servers/primary-ips/faq/
[hz-bill]: https://docs.hetzner.com/cloud/billing/faq/
[hz-create]: https://docs.hetzner.com/cloud/servers/getting-started/creating-a-server/
[hz-api]: https://docs.hetzner.cloud/cloud.spec.json
[hz-faq]: https://docs.hetzner.com/cloud/servers/faq/
[hz-snap]: https://docs.hetzner.com/cloud/servers/backups-snapshots/overview/
[hz-token]: https://docs.hetzner.com/cloud/api/getting-started/generating-api-token/
[hz-gfaq]: https://docs.hetzner.com/cloud/general/faq/
[fly-over]: https://docs.fly.io/machines/overview
[fly-price]: https://fly.io/pricing.md
[fly-price-docs]: https://docs.fly.io/about/pricing
[fly-size]: https://docs.fly.io/machines/guides-examples/machine-sizing
[fly-api]: https://docs.fly.io/api/machines/openapi.json
[fly-res]: https://docs.fly.io/machines/api/machines-resource
[fly-podman]: https://community.fly.io/t/podman-and-gvisor/26529
[fly-cg]: https://community.fly.io/t/can-fly-machines-support-guest-cgroup-v2-controls-and-xfs-project-quotas/29044
[kernel-cg]: https://docs.kernel.org/admin-guide/cgroup-v2.html
[fly-restart]: https://docs.fly.io/machines/guides-examples/machine-restart-policy
[fly-cost]: https://docs.fly.io/about/cost-management
[fly-host]: https://docs.fly.io/apps/trouble-host-unavailable
[fly-tok]: https://docs.fly.io/security/tokens
[spr]: https://fly.io/sprites/
[spr-docs]: https://docs.fly.io/sprites
[spr-disk]: https://docs.fly.io/sprites/sprites-2/disks.md
[spr-life]: https://docs.fly.io/sprites/concepts/lifecycle.md
[spr-create]: https://docs.fly.io/sprites/api/2026-12-01/sprites/create-a-sprite.md
[spr-list]: https://docs.fly.io/sprites/api/2026-12-01/sprites/list-sprites.md
[spr-del]: https://docs.fly.io/sprites/api/2026-12-01/sprites/delete-a-sprite.md
[spr-spend]: https://docs.fly.io/sprites/sprites-2/spend-limits.md
[spr-tok]: https://docs.fly.io/sprites/sprites-2/scoped-tokens.md
[aim]: https://aimultiple.com/ai-agent-sandbox
[csdk]: https://www.computesdk.com/benchmarks/sandboxes/burst-tti
[cf-faq]: https://developers.cloudflare.com/containers/faq/
[cf-blog]: https://blog.cloudflare.com/faster-agent-sandboxes/
[cf-price]: https://developers.cloudflare.com/containers/pricing/
[cf-lim]: https://developers.cloudflare.com/containers/platform-details/limits/
[cf-out]: https://developers.cloudflare.com/containers/configuration/outbound-traffic/
[cf-class]: https://developers.cloudflare.com/containers/container-class/
[cf-arch]: https://developers.cloudflare.com/containers/platform-details/architecture/
[cf-662]: https://github.com/cloudflare/sandbox-sdk/issues/662
[cf-do]: https://developers.cloudflare.com/containers/api/durable-object-container/
[cf-wr]: https://developers.cloudflare.com/workers/wrangler/commands/containers/
[cf-roll]: https://developers.cloudflare.com/containers/configuration/rollouts/
[cf-spend]: https://developers.cloudflare.com/changelog/post/2026-11-13-spend-management/
[cf-pol]: https://developers.cloudflare.com/containers/configuration/scheduling-policy/
[gke-cap]: https://docs.cloud.google.com/kubernetes-engine/docs/how-to/capacity-provisioning
[gke-price]: https://cloud.google.com/kubernetes-engine/pricing
[gke-res]: https://docs.cloud.google.com/kubernetes-engine/docs/concepts/autopilot-resource-requests
[gke-ext]: https://docs.cloud.google.com/kubernetes-engine/docs/how-to/extended-duration-pods
[gke-cg]: https://docs.cloud.google.com/kubernetes-engine/docs/how-to/writable-cgroups
[gke-sec]: https://docs.cloud.google.com/kubernetes-engine/docs/concepts/autopilot-security
[gcp-bud]: https://docs.cloud.google.com/billing/docs/how-to/budgets
[eks-auto]: https://aws.amazon.com/blogs/containers/faster-nodes-smarter-scaling-whats-new-inside-amazon-elastic-kubernetes-service-amazon-eks-auto-mode/
[eks-price]: https://aws.amazon.com/eks/pricing/
[eks-nodeadm]: https://awslabs.github.io/amazon-eks-ami/nodeadm/doc/examples/
[br-890]: https://github.com/bottlerocket-os/bottlerocket-core-kit/pull/890
[ctd-10924]: https://github.com/containerd/containerd/issues/10924
[ctd-11131]: https://github.com/containerd/containerd/pull/11131
[kep]: https://www.kubernetes.dev/resources/keps/5474/
[moby]: https://github.com/moby/moby/pull/48828
[k8s-job]: https://kubernetes.io/docs/concepts/workloads/controllers/job/
[k8s-labels]: https://kubernetes.io/docs/concepts/overview/working-with-objects/labels/
[e2b-price]: https://e2b.dev/pricing
[e2b-bill]: https://e2b.dev/docs/billing
[e2b-pers]: https://e2b.dev/docs/sandbox/persistence
[e2b-tpl]: https://docs.e2b.dev/template/quickstart
[e2b-net]: https://e2b.dev/docs/sandbox/internet-access
[e2b-cg]: https://raw.githubusercontent.com/e2b-dev/infra/main/packages/envd/internal/services/cgroups/cgroup2.go
[e2b-docker]: https://docs.e2b.dev/template/examples/docker.md
[e2b-sbx]: https://e2b.dev/docs/sandbox
[e2b-create]: https://e2b.dev/docs/api-reference/sandboxes/create-sandbox
[e2b-list]: https://e2b.dev/docs/sandbox/list
[e2b-proj]: https://docs.e2b.dev/projects.md
[day-v0]: https://www.daytona.io/docs/en/sandboxes/
[day-home]: https://www.daytona.com/
[day-price]: https://www.daytona.com/pricing
[day-bill]: https://www.daytona.com/docs/billing
[day-cpu]: https://www.daytona.com/docs/linux-sandboxes/cpu-cores.md
[day-lim]: https://www.daytona.com/docs/limits
[day-life]: https://www.daytona.com/docs/lifecycle
[day-pers]: https://www.daytona.com/docs/persistence.md
[day-net]: https://www.daytona.com/docs/network-limits.md
[day-sbx]: https://www.daytona.com/docs/sandboxes
[day-docker]: https://www.daytona.com/docs/docker.md
[day-api]: https://www.daytona.com/docs/api/daytona/sandboxes.md
[day-meta]: https://www.daytona.com/docs/linux-sandboxes/metadata.md
[day-pre]: https://www.daytona.com/docs/preemption.md
[day-keys]: https://www.daytona.com/docs/api-keys.md
[mod-price]: https://modal.com/pricing
[mod-res]: https://modal.com/docs/guide/resources
[mod-life]: https://modal.com/docs/guide/sandbox-lifecycle
[mod-snap]: https://modal.com/docs/guide/sandbox-snapshots
[mod-net]: https://modal.com/docs/guide/sandbox-networking
[mod-vm]: https://modal.com/docs/guide/vm-sandboxes
[mod-rt]: https://modal.com/docs/guide/runtime-and-platform
[mod-ref]: https://modal.com/docs/reference/modal.Sandbox
[mod-guide]: https://modal.com/docs/guide/sandboxes
[mod-su]: https://modal.com/docs/guide/service-users
[mod-bud]: https://modal.com/docs/guide/budgets
