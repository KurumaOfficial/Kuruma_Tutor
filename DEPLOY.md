# Запуск KURUMA Tutor на Debian

Приложение отдаёт интерфейс и API одним бинарником. По умолчанию Go слушает только `127.0.0.1:8080`. Caddy завершает TLS на `ivankhm.com` и передаёт запросы приложению. Подготовьте сервер с рабочими DNS-записями и входящими портами 80 и 443. В архиве выпуска есть бинарники для `x86_64` и `aarch64`.

## Обновление с 1.0 или 1.1 до 1.2

Скачайте архив и `SHA256SUMS` из одного выпуска в отдельный каталог. Версия 1.2 использует ту же схему Google Sheets v3. Сохраните действующий `/etc/kuruma/kuruma.env` с ID таблицы и секретами. Для обновления существующей службы после резервной копии выполните команды из каталога загрузки.

Если в 1.1 уже были настроены Chromium и ключ DeepSeek, добавьте `QUIZ_DIRECT_ENABLED=1` в `/etc/kuruma/kuruma.env` перед перезапуском. Тогда по адресу `/tests` сразу откроется форма без входа. Старый адрес `/admin#tests` открывает обычный кабинет. При первой настройке тестов см. [инструкцию ниже](#quiz).

```sh
sha256sum -c SHA256SUMS
tar -xzf kuruma-tutor-v1.2.0-linux.tar.gz
arch=$(dpkg --print-architecture)
sudo install -m 0755 "bin/$arch/kuruma" /opt/kuruma/kuruma.new
sudo cp -p /opt/kuruma/kuruma /opt/kuruma/kuruma.previous
sudo mv /opt/kuruma/kuruma.new /opt/kuruma/kuruma
sudo systemctl restart kuruma
curl --retry 12 --retry-connrefused --retry-delay 3 -fsS http://127.0.0.1:8080/api/v1/ready
```

<a id="quiz"></a>
## Прямой доступ к ИИ-тестам

Страница `/tests` не связана с меню и помечена `noindex`. Новый `deploy/kuruma-quiz.conf` задаёт `QUIZ_DIRECT_ENABLED=1`. Любой посетитель с адресом сможет запускать тесты за счёт серверного ключа DeepSeek. Для ограничения доступа владельцем задайте `QUIZ_DIRECT_ENABLED=0` в `/etc/kuruma/kuruma.env`. При отсутствии настройки сервер требует вход владельца. В режиме `benchmark` и без ключа запуск отключён.

Для рабочего сервера установите Chromium с поддержкой песочницы и шрифтами с кириллицей. При первой настройке создайте файл с правами 0600 под root и введите в редакторе одну строку с новым ключом DeepSeek. При замене существующего ключа достаточно `sudoedit` и перезапуска службы.

```sh
sudo apt-get install chromium chromium-sandbox fonts-liberation
sudo install -d -m 0700 /etc/kuruma
sudo touch /etc/kuruma/deepseek.key
sudo chmod 0600 /etc/kuruma/deepseek.key
sudoedit /etc/kuruma/deepseek.key
sudo install -d -m 0755 /etc/systemd/system/kuruma.service.d
sudo install -m 0644 deploy/kuruma-quiz.conf /etc/systemd/system/kuruma.service.d/quiz.conf
sudo systemctl daemon-reload
sudo systemctl restart kuruma
curl --retry 12 --retry-connrefused --retry-delay 3 -fsS http://127.0.0.1:8080/api/v1/ready
```

`LoadCredential` передаёт файл службе. Оставьте `DEEPSEEK_API_KEY` пустым, а `DEEPSEEK_API_KEY_FILE` и `QUIZ_CHROME_PATH` в `kuruma.env` закомментированными, чтобы использовались значения из `quiz.conf`. При прямом запуске приложения разрешён один источник ключа — `DEEPSEEK_API_KEY_FILE` или `DEEPSEEK_API_KEY`. Одновременное указание двух источников или ошибка чтения файла остановит запуск. Для отключения удалите только установленный `quiz.conf`, выполните `sudo systemctl daemon-reload` и перезапустите службу.

Для запуска Chromium нужны доступные непривилегированные пользовательские пространства имён и место во временном каталоге. Проверьте работу из-под пользователя службы командой `sudo -u kuruma chromium --headless --dump-dom about:blank` с доступным для записи временным профилем. Для контейнера добавьте `--build-arg WITH_QUIZ=1` при сборке, подключите файл ключа только для чтения с доступом для UID 11001, задайте путь через `DEEPSEEK_API_KEY_FILE` и используйте окружение с поддержкой песочницы Chromium. Передавать ключ при сборке образа не требуется.

Проверьте `/tests` в отдельном браузере на своей тренировочной ссылке. Серверу нужны HTTPS-соединения с `naurok.com.ua` и `api.deepseek.com`. Модель видит содержимое экрана, включая возможные персональные данные. При остановке остаются уже отправленные на платформу ответы. Кадры доступны только сессии, запустившей тест. Последний снимок хранится в памяти до 10 минут. При ошибках доступа проверьте ключ, баланс и квоты DeepSeek. При запросе ручной проверки запуск может прерваться.

## 1. Приватный Google Sheets

1. В Google Cloud откройте выделенный проект и включите [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com).
2. Для проекта KURUMA Tutor уже настроена федерация X.509 с отдельным центром сертификации. В Google Cloud сопоставляется `CN=kuruma-sheets`, а условие требует URI SAN `spiffe://ivankhm.com/kuruma/sheets`. Сервисный аккаунт получает краткоживущие токены через Workload Identity Federation. Для другой таблицы или проекта можно настроить собственный ADC. [Документация Google Cloud по X.509](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-x509-certificates).
3. В приватной таблице добавьте email service account как редактора именно этого файла. Доступ по ссылке оставьте ограниченным. Скопируйте идентификатор между `/d/` и `/edit` в `GOOGLE_SPREADSHEET_ID`.
4. Для Debian сгенерируйте отдельный клиентский ключ на сервере, выпустите сертификат с указанными CN и URI SAN через настроенный CA и проверьте срок его действия. Установите файлы по инструкции ниже. Для стандартного ADC в другом окружении положите свою конфигурацию в `/etc/kuruma/google-sheets.json` с владельцем root и правами 0600.

В тесте с реальным API укажите **другую, отдельную приватную таблицу**. Тест создаёт схему и сохраняет одну тестовую блокировку для проверки восстановления после перезапуска.

```sh
KT_LIVE_SMOKE=1 KT_TEST_SPREADSHEET_ID='идентификатор_тестовой_таблицы' \
  GOOGLE_APPLICATION_CREDENTIALS='/полный/путь/google-sheets.json' \
  GOOGLE_API_CERTIFICATE_CONFIG='/полный/путь/certificate_config.json' \
  go test -count=1 ./internal/store -run '^TestLiveSheets$' -v
```

## 2. Копирование файлов

На сервере установите Caddy и CA-сертификаты из доверенного репозитория. Распакуйте архив и выполните из его каталога команды ниже. Для `aarch64` подставьте `bin/arm64/kuruma` вместо `bin/amd64/kuruma`.

```sh
sudo adduser --system --group --home /opt/kuruma --no-create-home kuruma
sudo install -d -m 0755 /opt/kuruma
sudo install -d -m 0700 /etc/kuruma
sudo install -m 0755 bin/amd64/kuruma /opt/kuruma/kuruma
sudo install -m 0600 .env.example /etc/kuruma/kuruma.env
sudo install -m 0644 deploy/kuruma.service /etc/systemd/system/kuruma.service
```

Для федерации KURUMA установите конфигурацию и drop-in. Пути `/путь/к/…` обозначают клиентский сертификат и его ключ, подготовленные для Debian. Приватный ключ CA используется на машине выпуска сертификатов. При ротации замените оба клиентских файла и перезапустите `kuruma`, чтобы обновить `LoadCredential`.

```sh
sudo install -m 0600 deploy/google-sheets-x509.example.json /etc/kuruma/google-sheets.json
sudo install -m 0600 deploy/certificate-config.example.json /etc/kuruma/certificate_config.json
sudo install -m 0600 /путь/к/gsheets-client.pem /etc/kuruma/gsheets-client.pem
sudo install -m 0600 /путь/к/gsheets-client.key /etc/kuruma/gsheets-client.key
sudo install -d -m 0755 /etc/systemd/system/kuruma.service.d
sudo install -m 0644 deploy/kuruma-sheets-x509.conf /etc/systemd/system/kuruma.service.d/sheets-x509.conf
```

Сгенерируйте парольный хэш и два независимых секрета. Вставьте значения в `/etc/kuruma/kuruma.env` под соответствующими именами. Значения хранятся на сервере. `BOOKING_SECRET` используется для идентификаторов повторных запросов, поэтому сохраняйте его при обновлении и откате.

```sh
/opt/kuruma/kuruma hash-password
/opt/kuruma/kuruma secret
/opt/kuruma/kuruma secret
sudoedit /etc/kuruma/kuruma.env
```

Если заполнить `CONTACT_EMAIL`, на публичной странице появится контактная ссылка. Подтверждение записи с HTML-разметкой и текстовой версией отправляется ученику, который указал email.

Блок «Розробка на замовлення» по умолчанию скрыт. Чтобы показать его, установите `CUSTOM_PROJECTS_ENABLED=1` в `/etc/kuruma/kuruma.env` и выполните `sudo systemctl restart kuruma`. Значение `0` скрывает блок при следующем запуске. Сборка приложения для переключения не требуется.

### Подтверждения по почте через Resend

Для отправки реальным получателям подтвердите домен отправителя в Resend. Добавьте в `/etc/kuruma/kuruma.env` настройки серверного ключа и адреса с подтверждённого домена. Для проверки используйте адрес `delivered@resend.dev` и отправителя `onboarding@resend.dev`. [Настройка домена в Resend](https://resend.com/docs/dashboard/domains/introduction) · [Тестовые адреса Resend](https://resend.com/docs/dashboard/emails/send-test-emails).

```dotenv
RESEND_API_KEY=
RESEND_FROM='KURUMA Tutor <booking@ivankhm.com>'
```

Адрес в примере подходит после подтверждения `ivankhm.com`. Если обе переменные Resend пусты, можно использовать существующий SMTP с `SMTP_ADDR`, `SMTP_FROM`, `SMTP_TLS=tls` или `starttls` и данными для входа. Пустые настройки обоих транспортов отключают письма.

Статус `sent` означает, что провайдер принял письмо. Фактический статус доставки виден в Resend. Сайт повторяет запросы Resend с идентификатором события, чтобы повторная попытка в течение окна идемпотентности сервиса использовала ту же отправку.

## 3. Telegram

Создайте новый токен для бота через [BotFather](https://t.me/BotFather), если предыдущий уже передавался в переписке. Назначьте получателем свой приватный чат. Как узнать ID чата без добавления стороннего бота:

1. Сгенерируйте короткоживущий код командой `/opt/kuruma/kuruma secret`.
2. Напишите своему боту в Telegram `/start ВАШ_КОД`.
3. Локально задайте `TELEGRAM_BOT_TOKEN` и `TELEGRAM_PAIR_CODE` через скрытый ввод, затем запустите команду. Она выводит только числовой ID совпавшего приватного чата.

```bash
read -rsp 'Telegram bot token: ' TELEGRAM_BOT_TOKEN; printf '\n'
read -rsp 'Telegram pairing code: ' TELEGRAM_PAIR_CODE; printf '\n'
export TELEGRAM_BOT_TOKEN TELEGRAM_PAIR_CODE
/opt/kuruma/kuruma telegram-chat
unset TELEGRAM_BOT_TOKEN TELEGRAM_PAIR_CODE
```

Заполните `TELEGRAM_BOT_TOKEN` и `TELEGRAM_CHAT_ID` в файле окружения systemd. Уведомления о записи, отмене и предстоящем занятии включают имя ученика, дату и время по Осло, формат, язык заявки, номер записи и ссылку в кабинет. Телефон и email остаются в кабинете. Активный webhook мешает получению обновлений командой `telegram-chat`. В таком случае укажите уже известный Chat ID. [Telegram Bot API](https://core.telegram.org/bots/api).

Приложение повторяет ошибки доставки по очереди в Sheets, до шести попыток. Если внешний транспорт успел принять сообщение перед остановкой процесса, может прийти повтор. Письма и Telegram необязательны для сохранения бронирования.

Напоминания за 10 минут используют существующие настройки Telegram и почты. Для email ученик указывает адрес при записи. Сохраняйте один работающий экземпляр службы, чтобы она могла отправлять напоминания по расписанию. После перезапуска служба подхватит ещё не начавшиеся занятия.

## 4. Миграция и старт

Первый запуск нового бинарника автоматически обновляет существующие схемы v1 и v2 до v3 и добавляет колонку `lang` в `Bookings`. Перед обновлением остановите предыдущий процесс и сделайте приватную копию таблицы по инструкции ниже. Для новой пустой таблицы укажите её ID в `/etc/kuruma/kuruma.env` и выполните `bootstrap` с рабочими ADC. При запуске команды вне systemd укажите абсолютные пути к конфигурациям в `GOOGLE_APPLICATION_CREDENTIALS` и `GOOGLE_API_CERTIFICATE_CONFIG`. В конфигурации сертификата укажите доступные этому процессу пути к клиентскому сертификату и ключу.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now kuruma
curl -fsS http://127.0.0.1:8080/api/v1/health
curl -fsS http://127.0.0.1:8080/api/v1/ready
```

Добавьте блок из `deploy/Caddyfile` в конфигурацию Caddy. Если сервер уже обслуживает другие домены, добавьте блок к существующим. Если перед Caddy работает Cloudflare или другой CDN, настройте доверенные прокси по их опубликованным сетям и проверяемый заголовок IP клиента. В шаблоне `X-Real-IP` формирует Caddy по своему `client_ip`. Прямой доступ к Go остаётся локальным. [Настройки reverse proxy Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -fsS https://ivankhm.com/api/v1/ready
```

Проверьте публичный календарь и вход на [ivankhm.com/admin](https://ivankhm.com/admin). Рабочий тест заявок и уведомлений выполняйте на отдельной таблице с тестовыми контактами и настройками доставки. `journalctl -u kuruma` показывает ошибки хранилища и типы ошибок уведомлений. Сервер не пишет контактные поля или токены в журналы.

## Резервная копия и откат

- Перед изменением схемы остановите писателя и сделайте приватную копию всей таблицы через **Файл → Создать копию**, включая скрытый лист ревизии. Проверьте содержимое копии и сохраните идентификатор отдельно от ключей.
- Перед обновлением сохраните предыдущий бинарник. Для отката на версию с совместимыми данными остановите service unit, замените бинарник, запустите его и проверьте readiness. Используйте тот же `BOOKING_SECRET`.
- После записи событий `email_reminder` или `telegram_reminder` для отката на бинарник без напоминаний нужна совместимая копия таблицы, даже если оба бинарника используют заголовки схемы v3.
- То же правило действует для записей с языком `en` или `nb` при откате на версию, которая поддерживала только украинский и русский.
- Для отката на бинарник со старой схемой используйте отдельную копию таблицы соответствующей версии. Проверьте расхождения с текущими данными, особенно бронирования и уведомления после даты резервной копии. Назначьте приложению ID проверенного файла и убедитесь, что прежний процесс полностью остановлен.
- Для Docker на Debian сборка выполняется через `docker build -t kuruma-tutor .`. Запускайте один контейнер с `--network host` для loopback Caddy. Подключите файлы ADC и, для X.509, конфигурацию сертификата, сертификат и клиентский ключ как read-only mounts. Укажите пути внутри контейнера. Используйте либо контейнер, либо systemd unit для бинарника.
