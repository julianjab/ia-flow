# Changelog

## [2.58.0](https://github.com/julianjab/ia-flow/compare/v2.57.1...v2.58.0) (2026-12-31)


### Features

* **pulse-iaflow:** cada respuesta hace lo que dice, y el merge se pregunta con el PR aprobado (pulse-term/T1479, pulse-term/T1480) ([#562](https://github.com/julianjab/ia-flow/issues/562)) ([3b96361](https://github.com/julianjab/ia-flow/commit/3b963618ccb485aa27fa5e34b7632fb4ec7ec66e))
* **pulse-iaflow:** lo escrito en un PRD o una duda pasa por el asistente y el pie dice que lo lee (pulse-term/T1180) ([#553](https://github.com/julianjab/ia-flow/issues/553)) ([16c59cf](https://github.com/julianjab/ia-flow/commit/16c59cf39aae12cf886c017e3f194e66240054b3))


### Bug Fixes

* **pulse-iaflow:** arranca con la Mac, encuentra pulse-agent y no repite lo aplazado (pulse-term/T1469, pulse-term/T1470) ([#560](https://github.com/julianjab/ia-flow/issues/560)) ([09638be](https://github.com/julianjab/ia-flow/commit/09638be9b57dc0c39b8495104bdeed784ade1347))
* **pulse-iaflow:** el LaunchAgent sigue arrancando al actualizar bun ([#561](https://github.com/julianjab/ia-flow/issues/561)) ([d622ade](https://github.com/julianjab/ia-flow/commit/d622adec71b2325dfc68df8202b6978ff19ec7db))

## [2.57.1](https://github.com/julianjab/ia-flow/compare/v2.57.0...v2.57.1) (2026-12-30)


### Bug Fixes

* **runner:** releer el board cuesta menos y la cuota agotada se reintenta ([#557](https://github.com/julianjab/ia-flow/issues/557)) ([64614c4](https://github.com/julianjab/ia-flow/commit/64614c4b98e50922c6a759b8ed7d58d45c1e06fb))

## [2.57.0](https://github.com/julianjab/ia-flow/compare/v2.56.0...v2.57.0) (2026-12-29)


### Features

* **pulse-iaflow:** el asistente lee la otra respuesta y formula las preguntas que no quedan claras (pulse-term/T1176) ([#551](https://github.com/julianjab/ia-flow/issues/551)) ([ad04731](https://github.com/julianjab/ia-flow/commit/ad04731d6aad84b566c07454c45c196e958f39b4))
* **runner,pulse-iaflow:** las dudas llevan opciones declaradas y las preguntas dicen qué corren (pulse-term/T1217) ([#555](https://github.com/julianjab/ia-flow/issues/555)) ([9a6e9ff](https://github.com/julianjab/ia-flow/commit/9a6e9ff63a8dfebdb8b27611046711b46a94142d))


### Bug Fixes

* **provider-anthropic-api:** una corrida cortada desde afuera corta el pedido en curso (T391) ([#537](https://github.com/julianjab/ia-flow/issues/537)) ([579446f](https://github.com/julianjab/ia-flow/commit/579446f35385793823b4d7a26a4543678857219b))
* **web:** Vite 6.4.6, sin las copias con la falla de seguridad ([#556](https://github.com/julianjab/ia-flow/issues/556)) ([436efda](https://github.com/julianjab/ia-flow/commit/436efda58311b8fdcf69e7090f7aa9709fab1223))

## [2.56.0](https://github.com/julianjab/ia-flow/compare/v2.55.0...v2.56.0) (2026-12-18)


### Features

* **agent-engine,runner:** el ref de un subagente puede ser de otra fuente (T97) ([#547](https://github.com/julianjab/ia-flow/issues/547)) ([86afe09](https://github.com/julianjab/ia-flow/commit/86afe09c35181e5cfc950077047ec477fd898ca7))

## [2.55.0](https://github.com/julianjab/ia-flow/compare/v2.54.1...v2.55.0) (2026-12-18)


### Features

* **agent-engine,runner:** subagentes (agents:) de un agente, fase 1 (T381) ([#536](https://github.com/julianjab/ia-flow/issues/536)) ([c1a7862](https://github.com/julianjab/ia-flow/commit/c1a786209c6e1c955f42d712e705bc881f64a3d5))
* **slack:** las propuestas del asistente se confirman con un clic en Slack (slack.action) (T380) ([#534](https://github.com/julianjab/ia-flow/issues/534)) ([5341736](https://github.com/julianjab/ia-flow/commit/534173637b5cd3c3a70cba2b6dc3e62b06a23fab))

## [2.54.1](https://github.com/julianjab/ia-flow/compare/v2.54.0...v2.54.1) (2026-12-18)


### Bug Fixes

* **provider-cli:** el diálogo de confianza repite la ↓ que se pierde y no deja la corrida colgada ([#539](https://github.com/julianjab/ia-flow/issues/539)) ([d550408](https://github.com/julianjab/ia-flow/commit/d5504088e7ca19efdc48e0453d9d8150a65aa98e))
* **runner:** la bandeja no relee el board más de una vez por minuto ni con cada webhook del CI ([#544](https://github.com/julianjab/ia-flow/issues/544)) ([6ff5608](https://github.com/julianjab/ia-flow/commit/6ff560839fc9e89fbe1f75f52acad5e8e11bb0a3))

## [2.54.0](https://github.com/julianjab/ia-flow/compare/v2.53.0...v2.54.0) (2026-12-18)


### Features

* **provider-cli:** rejectProjectMcp — un host no lanza ni aprueba los MCP del .mcp.json del repo ([#533](https://github.com/julianjab/ia-flow/issues/533)) ([120eb83](https://github.com/julianjab/ia-flow/commit/120eb83c72954d7c4b498ccb6121469c2a23b930))
* **runner:** host.pauseWhen — un host deja de aceptar trabajo nuevo con la máquina cargada ([#532](https://github.com/julianjab/ia-flow/issues/532)) ([851187e](https://github.com/julianjab/ia-flow/commit/851187e60ae8d72cd613683e5e4996bf48c57bb9))


### Bug Fixes

* **provider-cli:** el diálogo de confianza que abre en "No, exit" se acepta, sólo por el worktree de la corrida ([#531](https://github.com/julianjab/ia-flow/issues/531)) ([4c715eb](https://github.com/julianjab/ia-flow/commit/4c715eb72aa6a8884eef1989808c648b0e5b8fc0))
* **runner:** un host con la Messages API traduce el providerConfig escrito para el CLI (T366) ([#522](https://github.com/julianjab/ia-flow/issues/522)) ([7f00221](https://github.com/julianjab/ia-flow/commit/7f00221ce4d5c442d4404ff03f68047eb6a1d4a2))

## [2.53.0](https://github.com/julianjab/ia-flow/compare/v2.52.1...v2.53.0) (2026-12-17)


### Features

* **provider-remote:** hosts con identidad de GitHub, nombre amarrado al login (T366) ([#518](https://github.com/julianjab/ia-flow/issues/518)) ([1188ae5](https://github.com/julianjab/ia-flow/commit/1188ae5488e5e8e8654dd0918922bedd5cfff4bc))
* **provider-remote:** proxy de MCP por corrida para hosts con identidad (T366) ([#519](https://github.com/julianjab/ia-flow/issues/519)) ([e9902ca](https://github.com/julianjab/ia-flow/commit/e9902ca0eb1cfd53a017ccbd8fba4c508d8faad5))


### Bug Fixes

* **providers:** las credenciales de ia-flow no llegan al CLI del agente ni a sus hijos (T366) ([#520](https://github.com/julianjab/ia-flow/issues/520)) ([2814c15](https://github.com/julianjab/ia-flow/commit/2814c158eae8171f3a73cddfb8a8cee98b03a4c8))

## [2.52.1](https://github.com/julianjab/ia-flow/compare/v2.52.0...v2.52.1) (2026-12-17)


### Bug Fixes

* **github-tools:** react_to_comment no le pega a GitHub por un comentario que llegó por Slack (T275) ([#493](https://github.com/julianjab/ia-flow/issues/493)) ([9509bf4](https://github.com/julianjab/ia-flow/commit/9509bf454dd8c709bad994e29ff4e3baf58684be))
* **runner:** request_slack_review distingue un hilo que nació para este PR de uno anterior (T275) ([#494](https://github.com/julianjab/ia-flow/issues/494)) ([df840f8](https://github.com/julianjab/ia-flow/commit/df840f8d0032e3cc7ebb342b4dd155d37e2c3756))

## [2.52.0](https://github.com/julianjab/ia-flow/compare/v2.51.0...v2.52.0) (2026-12-17)


### Features

* **slack:** slack_set_status muestra que el agente trabaja; un evento con guarda se revalida siempre (T71, T70) ([#516](https://github.com/julianjab/ia-flow/issues/516)) ([2e52aac](https://github.com/julianjab/ia-flow/commit/2e52aacda57ebd7958cc712c79145adaab6c6516))


### Bug Fixes

* **runner:** la poda no borra traza reciente ni recorre event_log al vaciar payloads (hotfix de [#513](https://github.com/julianjab/ia-flow/issues/513)) ([#514](https://github.com/julianjab/ia-flow/issues/514)) ([96ac2be](https://github.com/julianjab/ia-flow/commit/96ac2bed92791252e245a69ef78218a76c60837f))

## [2.51.0](https://github.com/julianjab/ia-flow/compare/v2.50.0...v2.51.0) (2026-12-17)


### Features

* **engine:** un onError lee qué falló en steps.error (T52) ([#511](https://github.com/julianjab/ia-flow/issues/511)) ([659bae6](https://github.com/julianjab/ia-flow/commit/659bae6405178361ff27fd1ee845c8ff4814f44f))


### Bug Fixes

* **runner:** el arranque no recorre la base, sin busy-loop del selector y sin payloads viejos de skipped (T47, T63, T65) ([#513](https://github.com/julianjab/ia-flow/issues/513)) ([4e77f59](https://github.com/julianjab/ia-flow/commit/4e77f5973b811b84a93d12670023418325a1c97e))

## [2.50.0](https://github.com/julianjab/ia-flow/compare/v2.49.0...v2.50.0) (2026-12-17)


### Features

* **engine:** hechos del review en el payload y whenText.fields (T48) ([#509](https://github.com/julianjab/ia-flow/issues/509)) ([33cdd7e](https://github.com/julianjab/ia-flow/commit/33cdd7e4740ae6627abf21366ae0ff9df65df007))


### Bug Fixes

* **github-tools,runner-v2:** task.ci espera los checks requeridos del head (T243) ([#477](https://github.com/julianjab/ia-flow/issues/477)) ([4a80bf2](https://github.com/julianjab/ia-flow/commit/4a80bf2908d052ecc9f9eb8aa2ba88c009dda8f7))

## [2.49.0](https://github.com/julianjab/ia-flow/compare/v2.48.0...v2.49.0) (2026-12-17)


### Features

* **assistant:** fijar el login de assistant_list_tasks desde la config (T348) ([#507](https://github.com/julianjab/ia-flow/issues/507)) ([f5da865](https://github.com/julianjab/ia-flow/commit/f5da8656b1509ca06ad97995699862bfa59f70c1))


### Bug Fixes

* **pulse-iaflow:** cortar el bucle de anotaciones de pulse-iaflowd (T288) ([#487](https://github.com/julianjab/ia-flow/issues/487)) ([418694f](https://github.com/julianjab/ia-flow/commit/418694f42aaa6f6d770680f60c866596db7000c5))

## [2.48.0](https://github.com/julianjab/ia-flow/compare/v2.47.0...v2.48.0) (2026-12-16)


### Features

* **agent-engine:** condiciones con nombre y árbol all/any/not/ref en main (T179) ([#445](https://github.com/julianjab/ia-flow/issues/445)) ([7b40270](https://github.com/julianjab/ia-flow/commit/7b402701dd72bd5013bf823a1dca77194055c754))
* **agent-engine:** condiciones y políticas con nombre en el store de definiciones, una por fila (T186) ([#475](https://github.com/julianjab/ia-flow/issues/475)) ([483779c](https://github.com/julianjab/ia-flow/commit/483779c1adddf9bf71c674d020bfb1ab9cf7a8c9))
* **agent-engine:** exits en el grupo parallel y autoría en v3 (T136, T137) ([#436](https://github.com/julianjab/ia-flow/issues/436)) ([639fe9c](https://github.com/julianjab/ia-flow/commit/639fe9c9216f74957cc1d39607305e2064b5d57b))
* **agent-engine:** exits por paso de agente y salidas optional (T175) ([#443](https://github.com/julianjab/ia-flow/issues/443)) ([68ecafd](https://github.com/julianjab/ia-flow/commit/68ecafd88cac5850ff13badd06f25bf77d67a9ad))
* **agent-engine:** paso choose y políticas con nombre, sobre main (T97, T178; reemplaza [#419](https://github.com/julianjab/ia-flow/issues/419)) ([#444](https://github.com/julianjab/ia-flow/issues/444)) ([5fa29f7](https://github.com/julianjab/ia-flow/commit/5fa29f70b64697b114e17ffe95709d1677d73f69))
* **assistant:** el asistente contesta en Slack, sólo en el hilo o el DM del pedido (T344) ([#505](https://github.com/julianjab/ia-flow/issues/505)) ([3400b1c](https://github.com/julianjab/ia-flow/commit/3400b1cca39bf0e44d9e20d4d93d997109b607ba))
* avisar a quien comentó cuando su comentario no corrió (T324) ([#497](https://github.com/julianjab/ia-flow/issues/497)) ([ccd8238](https://github.com/julianjab/ia-flow/commit/ccd8238b292dda5eff5c58ffff9ca9e8163a743d))
* **engine:** el motivo de una interrupción, por pipeline y por interruptOn (T332) ([#502](https://github.com/julianjab/ia-flow/issues/502)) ([c9e2430](https://github.com/julianjab/ia-flow/commit/c9e243078767608957fc3347c780ad561ddc97af))
* **engine:** ifQueued merge — los eventos en cola corren en una ejecución (T326) ([#500](https://github.com/julianjab/ia-flow/issues/500)) ([f5bc1f6](https://github.com/julianjab/ia-flow/commit/f5bc1f6740d515c59a17a9a031ecee5e96d3a888))
* **engine:** ifRunning interrupt en una reacción, sin abrir ejecución (T331) ([#501](https://github.com/julianjab/ia-flow/issues/501)) ([096f2fe](https://github.com/julianjab/ia-flow/commit/096f2fe25bd5f7f184c2bc44841e0437f8f09318))
* **engine:** lo que necesita una config por eventos — emit como pedido, guarda revalidada, topes, colas y briefs por razón (T22) ([#503](https://github.com/julianjab/ia-flow/issues/503)) ([cb64a7a](https://github.com/julianjab/ia-flow/commit/cb64a7a4b4cee22baaaa3baf6f2ab720dd277473))
* **runner-v2:** App de bloques — backend B1–B7 (T180) ([#447](https://github.com/julianjab/ia-flow/issues/447)) ([7dbb3e9](https://github.com/julianjab/ia-flow/commit/7dbb3e95702f1b5d4017ae33907b2203ea9e31f8))
* **runner-v2:** board issue-status — la columna desde el Status nativo del issue (T72) ([#457](https://github.com/julianjab/ia-flow/issues/457)) ([9f051a6](https://github.com/julianjab/ia-flow/commit/9f051a6ef291b38c757c1f152adfab3a3b412f91))
* **runner-v2:** condiciones y políticas con nombre como bloques de la API de la App (T241) ([#476](https://github.com/julianjab/ia-flow/issues/476)) ([b3a214b](https://github.com/julianjab/ia-flow/commit/b3a214b6b10082b97f5e706398959808588d9f84))
* **runner-v2:** el secreto de registro de un runner propio se guarda cifrado en reposo (T220) ([#473](https://github.com/julianjab/ia-flow/issues/473)) ([81b6e92](https://github.com/julianjab/ia-flow/commit/81b6e92d6e1254db2e7be69f44692e36b7cbdd35))
* **runner-v2:** IA_FLOW_SERVER_HOST — la interfaz en la que escucha el servidor (T180) ([#449](https://github.com/julianjab/ia-flow/issues/449)) ([16b2cbb](https://github.com/julianjab/ia-flow/commit/16b2cbb33ccd6c16e646afd135e273495354e931))
* **runner-v2:** la plantilla «desarrollo», genérica y versionada (B0, T180) ([#448](https://github.com/julianjab/ia-flow/issues/448)) ([98264e0](https://github.com/julianjab/ia-flow/commit/98264e02c3b51bcf1a5aefc474a18c16582d17f2))
* **runner-v2:** la task menciona a su owner al trabarse y se destraba con una respuesta en el issue (T229) ([#471](https://github.com/julianjab/ia-flow/issues/471)) ([9738728](https://github.com/julianjab/ia-flow/commit/97387287f398c16d1a3a82a5fad45622962457f8))
* **runner:** el asistente contesta «¿qué tengo pendiente?» de una persona, también desde Slack ([#496](https://github.com/julianjab/ia-flow/issues/496)) ([120d6ba](https://github.com/julianjab/ia-flow/commit/120d6ba1f86ea1927ebd3cd8e6e3e1e64f307c27))
* **runner:** el aviso de routes al arrancar, una línea por config (T110) y «(sin pipeline)» en el replay ([#439](https://github.com/julianjab/ia-flow/issues/439)) ([ee2ff8b](https://github.com/julianjab/ia-flow/commit/ee2ff8b662d71eaa932e199815175d1ebd164094))
* **runner:** la bandeja de una persona, GET /api/inbox?for=&lt;login&gt; ([#490](https://github.com/julianjab/ia-flow/issues/490)) ([bf6c8ad](https://github.com/julianjab/ia-flow/commit/bf6c8ad10b1375009dfd574e660bd3cdf06aed92))
* **runner:** las cards de la bandeja dicen de quién son: asignados, autor y reviewers del PR (T296) ([#489](https://github.com/julianjab/ia-flow/issues/489)) ([7e3f4d1](https://github.com/julianjab/ia-flow/commit/7e3f4d1cc624194c0d1207e0dd2049c46c9c55bc))
* **slack:** mensajes directos (isDm) y la pestaña Home (slack.home_opened) en el ingreso ([#495](https://github.com/julianjab/ia-flow/issues/495)) ([19cf2a2](https://github.com/julianjab/ia-flow/commit/19cf2a20db77a5e03db374d75c4825540b2c93c5))
* **slack:** slack_publish_home publica la pestaña Home de una persona (T343) ([#506](https://github.com/julianjab/ia-flow/issues/506)) ([87247f9](https://github.com/julianjab/ia-flow/commit/87247f974710dc0d1f8b4bcbbce54b96b8b90ee2))
* **web:** la App de configuración — login OAuth con callback, organizaciones y ámbitos (T247) ([#478](https://github.com/julianjab/ia-flow/issues/478)) ([ef6a836](https://github.com/julianjab/ia-flow/commit/ef6a8362f21d9e64a26b807d31b08a22765f4367))
* **web:** salidas por pipeline y flujos implícitos en la config (T151, T152, T115) ([#438](https://github.com/julianjab/ia-flow/issues/438)) ([deeb841](https://github.com/julianjab/ia-flow/commit/deeb8415328dc4357531c39b0aba7e8a79ea63f1))


### Bug Fixes

* **engine:** esperar el CI del head actual antes de pedir review, y no seguir done sin publicar (T232, T233) ([#474](https://github.com/julianjab/ia-flow/issues/474)) ([a66b8a6](https://github.com/julianjab/ia-flow/commit/a66b8a682f7baac275aedf9d78cb6cfc84d6cc52))
* **inbox:** no preguntar «¿Mergeo …?» antes de que el CI termine ([#504](https://github.com/julianjab/ia-flow/issues/504)) ([3ca0a53](https://github.com/julianjab/ia-flow/commit/3ca0a534e1f1ccb6ee15f415a7588fc03fb0f2da))
* **runner-v2:** el bash_run global usa el token de la instalación del repo de la task; nunca el del runner para una cuenta ajena (T212) ([#468](https://github.com/julianjab/ia-flow/issues/468)) ([c5e68a2](https://github.com/julianjab/ia-flow/commit/c5e68a284056377d10295c4a1c8dcde62b8abcce))
* **shared:** issue_comment declara los campos de un comentario que llegó por Slack ([#491](https://github.com/julianjab/ia-flow/issues/491)) ([593f1ac](https://github.com/julianjab/ia-flow/commit/593f1ac8196c3497d370e8695e65432ae7e70fab))

## [2.47.0](https://github.com/julianjab/ia-flow/compare/v2.46.0...v2.47.0) (2026-12-14)


### Features

* **agent-engine:** los eventos derivados llevan la task del padre y onExhausted es opcional (T162) ([#441](https://github.com/julianjab/ia-flow/issues/441)) ([5d14dd2](https://github.com/julianjab/ia-flow/commit/5d14dd2dac0081f549d679f3664e02fd0849c7d4))

## [2.46.0](https://github.com/julianjab/ia-flow/compare/v2.45.0...v2.46.0) (2026-12-14)


### Features

* **providers:** que el agente vea sus límites — vueltas de tools y tiempo de la corrida ([#416](https://github.com/julianjab/ia-flow/issues/416)) ([f5b8f0b](https://github.com/julianjab/ia-flow/commit/f5b8f0b87898df95b079d3f33ae4a2b0de778ffc))

## [2.45.0](https://github.com/julianjab/ia-flow/compare/v2.44.0...v2.45.0) (2026-12-14)


### Features

* **agent-engine:** catálogo de eventos y validación de los when al cargar, con los eventos del engine (T117, reemplaza [#418](https://github.com/julianjab/ia-flow/issues/418)) ([#432](https://github.com/julianjab/ia-flow/issues/432)) ([599a5f6](https://github.com/julianjab/ia-flow/commit/599a5f6c842fea76936859fbc37d489bec67b991))
* **agent-engine:** cómo terminó un agente, como eventos agent.&lt;id&gt;.&lt;salida&gt; (T98 P1) ([#426](https://github.com/julianjab/ia-flow/issues/426)) ([671c943](https://github.com/julianjab/ia-flow/commit/671c9433971b9090f42441182bcb9ce226d1fd1c))
* **agent-engine:** el default de una salida es un flujo implícito (T98 P3) ([#428](https://github.com/julianjab/ia-flow/issues/428)) ([dc4fbc8](https://github.com/julianjab/ia-flow/commit/dc4fbc8f52323b2cd4b91d96b002d28ae93ba40c))
* **agent-engine:** el onError y el onInterrupt del proyecto como flujos implícitos (T98 P3b) ([#429](https://github.com/julianjab/ia-flow/issues/429)) ([2661331](https://github.com/julianjab/ia-flow/commit/2661331154d217d6d9c36bb4d3b968c277c50b18))
* **agent-engine:** exits en el YAML del agente, con routes como forma vieja avisada (T98 P4) ([#430](https://github.com/julianjab/ia-flow/issues/430)) ([9c63d19](https://github.com/julianjab/ia-flow/commit/9c63d198f30d67125458424028d84bd33319b200))
* **agent-engine:** retirar la cascada de rutas — el proyecto sólo atiende fallos e interrupciones (T116, core v3 P5) ([#431](https://github.com/julianjab/ia-flow/issues/431)) ([4384398](https://github.com/julianjab/ia-flow/commit/438439859e51716491d344e2c480f5a5234fe129))
* **definitions:** outcomes en la pipeline, azúcar de routes (T98 P2) ([#427](https://github.com/julianjab/ia-flow/issues/427)) ([23691c1](https://github.com/julianjab/ia-flow/commit/23691c189b8b38505b2b7fbd395e538506514dbc))
* **runner:** `--replay-events` reproduce los eventos guardados contra el engine, en seco (T100) ([#420](https://github.com/julianjab/ia-flow/issues/420)) ([7757875](https://github.com/julianjab/ia-flow/commit/7757875abc231f451df261238e6c7bb2835a2617))


### Bug Fixes

* **github-tools:** request_pr_reviewers no le pide review al autor del PR ([#414](https://github.com/julianjab/ia-flow/issues/414)) ([a800de0](https://github.com/julianjab/ia-flow/commit/a800de050eb91f22cc91d6de315a27348b2a1750))

## [2.44.0](https://github.com/julianjab/ia-flow/compare/v2.43.3...v2.44.0) (2026-12-12)


### Features

* **runner-v2:** anthropic-api por un gateway propio y request_pr_reviewers (T59) ([#411](https://github.com/julianjab/ia-flow/issues/411)) ([57cf379](https://github.com/julianjab/ia-flow/commit/57cf3795d023791bad8fb6cb7858217e7817b6ee))

## [2.43.3](https://github.com/julianjab/ia-flow/compare/v2.43.2...v2.43.3) (2026-12-11)


### Bug Fixes

* **workspace:** reusar node_modules sólo si lo instalado es lo que pide el lockfile ([#407](https://github.com/julianjab/ia-flow/issues/407)) ([57ad833](https://github.com/julianjab/ia-flow/commit/57ad833b5288c284440c3115a35ed680cccc68fe))

## [2.43.2](https://github.com/julianjab/ia-flow/compare/v2.43.1...v2.43.2) (2026-12-09)


### Bug Fixes

* **runner-v2:** barrer carriles sin su task y PRs cerrados con trabajo sin pushear ([#405](https://github.com/julianjab/ia-flow/issues/405)) ([17bfe80](https://github.com/julianjab/ia-flow/commit/17bfe804e21998db46b51980d7ce29cc9a85edfe))

## [2.43.1](https://github.com/julianjab/ia-flow/compare/v2.43.0...v2.43.1) (2026-12-07)


### Bug Fixes

* **pulse-iaflow:** session: con el nombre de una sesión en una línea (pulse-term T728) ([#400](https://github.com/julianjab/ia-flow/issues/400)) ([fb7244e](https://github.com/julianjab/ia-flow/commit/fb7244ef48bde2f8300c4470f25fdc2839ef5358))
* **runner-v2:** identidad y firma de los commits del workspace desde el entorno ([#404](https://github.com/julianjab/ia-flow/issues/404)) ([c3eb46e](https://github.com/julianjab/ia-flow/commit/c3eb46e894b0ce776c37a3ffdaa222434f8bf655))

## [2.43.0](https://github.com/julianjab/ia-flow/compare/v2.42.0...v2.43.0) (2026-12-03)


### Features

* **pulse-iaflow:** el campo de la vista Runner con is:, repo:, status: y Atajos, sin segmentos (pulse-term T647) ([#393](https://github.com/julianjab/ia-flow/issues/393)) ([3c4dff2](https://github.com/julianjab/ia-flow/commit/3c4dff20b994da4971e9a148dbae07c272c2ea9a))
* **pulse-iaflow:** session: en el campo del Runner (pulse-term T708) ([#399](https://github.com/julianjab/ia-flow/issues/399)) ([fda4cd5](https://github.com/julianjab/ia-flow/commit/fda4cd55ff42334f969570db157228ad4db4f533))


### Bug Fixes

* **pulse-iaflow:** «⤓ Aquí» abre la sesión en el checkout del repo de la card (pulse-term T685) ([#397](https://github.com/julianjab/ia-flow/issues/397)) ([8fe6533](https://github.com/julianjab/ia-flow/commit/8fe653316e1a6cc2d2bd17acdbb625d09d9b5746))
* **pulse-iaflow:** pulse-iaflowd corre una sola vez y quit espera a que termine (pulse-term T660) ([#396](https://github.com/julianjab/ia-flow/issues/396)) ([4ded683](https://github.com/julianjab/ia-flow/commit/4ded683a19b433827a3bcf036dbf0377dde75829))
* **pulse-iaflow:** sin el .env del cwd y con la fuente del token en el log (pulse-term T686) ([#398](https://github.com/julianjab/ia-flow/issues/398)) ([235fb73](https://github.com/julianjab/ia-flow/commit/235fb738c837bb13599d6ab12a1093d1d8d4b4b6))
* **pulse-iaflow:** sin preguntas con el runner caído ni merge de un PR cerrado (pulse-term T661) ([#395](https://github.com/julianjab/ia-flow/issues/395)) ([fe81651](https://github.com/julianjab/ia-flow/commit/fe81651825fc3ed1478b4136dd3449ba71b31f5c))

## [2.42.0](https://github.com/julianjab/ia-flow/compare/v2.41.0...v2.42.0) (2026-12-02)


### Features

* **pulse-iaflow:** «Lo veo después» pospone la pregunta en vez de contestarla (T615) ([#388](https://github.com/julianjab/ia-flow/issues/388)) ([e24adad](https://github.com/julianjab/ia-flow/commit/e24adad8c914fc52d12e1e3eba052df7dec3fb95))
* **pulse-iaflow:** el runner de ia-flow en pulse-term (T552) ([#385](https://github.com/julianjab/ia-flow/issues/385)) ([ac2804f](https://github.com/julianjab/ia-flow/commit/ac2804f95f5e0d93a293da3ec2b7368cc041501a))
* **pulse-iaflow:** pulse-iaflow como fuente de pulse-flow: flow_socket y la op seen (T607, T608) ([#387](https://github.com/julianjab/ia-flow/issues/387)) ([5abc8a7](https://github.com/julianjab/ia-flow/commit/5abc8a71cacb9ce2d12fa08482da1312a8c7826d))


### Bug Fixes

* la otra respuesta de un PRD publica el comentario (pulse-term T645) ([#389](https://github.com/julianjab/ia-flow/issues/389)) ([2fea4b5](https://github.com/julianjab/ia-flow/commit/2fea4b5a71bb952c41caa4d5772439f905960c5b))
* **pulse-iaflow:** una decisión que el runner no pudo ejecutar vuelve cuando contesta y dice por qué (pulse-term T656) ([#391](https://github.com/julianjab/ia-flow/issues/391)) ([f3cf024](https://github.com/julianjab/ia-flow/commit/f3cf0245bcb119eefc3d013a51323bd1f148553b))
* **pulse-iaflow:** una duda sin su texto no se pregunta vacía (pulse-term T652) ([#390](https://github.com/julianjab/ia-flow/issues/390)) ([ae8cdb7](https://github.com/julianjab/ia-flow/commit/ae8cdb7c5d186080b81fa44b8048f6154a8e2f62))
* **runner:** la rama propuesta no repite la de otra task ni una del remoto (pulse-term T654) ([#392](https://github.com/julianjab/ia-flow/issues/392)) ([e67e5e5](https://github.com/julianjab/ia-flow/commit/e67e5e5acbd39538fa7c037e0cd31a4e3ebfad47))

## [2.41.0](https://github.com/julianjab/ia-flow/compare/v2.40.0...v2.41.0) (2026-11-30)


### Features

* **shell:** `env` en bash_run — las vars del host que reciben los comandos, por nombre ([#383](https://github.com/julianjab/ia-flow/issues/383)) ([1270ea5](https://github.com/julianjab/ia-flow/commit/1270ea5c8bda41ba7270fa12e27a272ac48368b5))

## [2.40.0](https://github.com/julianjab/ia-flow/compare/v2.39.1...v2.40.0) (2026-11-26)


### Features

* **llm-gateway:** prompt caching de Anthropic en chat completions ([#381](https://github.com/julianjab/ia-flow/issues/381)) ([970c755](https://github.com/julianjab/ia-flow/commit/970c75551327b7c1d2f5bcdf4e94c260a9942c8e))
* **runner-v2:** code en los 401 para distinguir el token del runner del de GitHub ([3442d70](https://github.com/julianjab/ia-flow/commit/3442d70a85d3b06fe6867691084aaed7d489c170))


### Bug Fixes

* **llm-gateway:** LLM_GATEWAY_SYSTEM_PROMPT como primer bloque system en chat completions ([#379](https://github.com/julianjab/ia-flow/issues/379)) ([e314df4](https://github.com/julianjab/ia-flow/commit/e314df4cf7e691abf5562f4f3a0add7b3fe55b7c))
* **menubar:** el 401 del token del runner no cierra la sesión de GitHub ([eeb27e4](https://github.com/julianjab/ia-flow/commit/eeb27e422608d93a9b88a235e7aad9a5d61981c6))
* **runner-v2:** reusar el canje de un refresh token repetido y loguear los rechazos ([5368ec2](https://github.com/julianjab/ia-flow/commit/5368ec2212ef2a2b3cea3ce87960a03382e77b3b))
* **web:** el 401 del token del runner no cierra la sesión de GitHub ([54eb047](https://github.com/julianjab/ia-flow/commit/54eb0474c86e0c2413d8a08472d3efc9c27562ec))

## [2.39.1](https://github.com/julianjab/ia-flow/compare/v2.39.0...v2.39.1) (2026-11-17)


### Bug Fixes

* **installer:** el menú arranca al instalar y no aparece tres veces ([d19165a](https://github.com/julianjab/ia-flow/commit/d19165a7dcf38d111136caed179a1b9853ab727a))

## [2.39.0](https://github.com/julianjab/ia-flow/compare/v2.38.0...v2.39.0) (2026-11-17)


### Features

* **installer:** IAFlow.pkg con el menú, la web y su túnel, que se actualiza solo ([e8a7337](https://github.com/julianjab/ia-flow/commit/e8a7337f64ec6f0a5a8cd4f81aeef7690540aa8e))
* **menubar:** modo instalado, con la web y el túnel como servicios ([b73cb66](https://github.com/julianjab/ia-flow/commit/b73cb66733319e65c5469d13a528a435e428e9b4))
* **web:** servidor propio para la web instalada ([cc99009](https://github.com/julianjab/ia-flow/commit/cc990096c36aeb4e091be024100df6e685c49b4f))


### Bug Fixes

* **installer:** el actualizador no recarga su propio job ([376c873](https://github.com/julianjab/ia-flow/commit/376c873763ffc999d99a59258fd3b4ca5a7236a8))
* **installer:** el túnel de la web es opt-in ([733452b](https://github.com/julianjab/ia-flow/commit/733452ba1414a96fd5870ae352b52a236384f582))


### Performance Improvements

* **menubar:** el buscador responde al escribir ([ff61a31](https://github.com/julianjab/ia-flow/commit/ff61a314cb0cfef2286a4d5b4b3233df5705f3e3))
* **web:** el buscador de la bandeja no filtra en cada tecla ([7f091e0](https://github.com/julianjab/ia-flow/commit/7f091e0a15c717604839a60c3d30bf05ef5a2d8b))

## [2.38.0](https://github.com/julianjab/ia-flow/compare/v2.37.0...v2.38.0) (2026-11-11)


### Features

* las tools le muestran imágenes al modelo, y view_image para el asistente ([#374](https://github.com/julianjab/ia-flow/issues/374)) ([f60720b](https://github.com/julianjab/ia-flow/commit/f60720b0a1768c2b3a783cdf37758771a756ea18))
* **web:** «Pedir diseño» y el estado del diseño en el PRD por aprobar de claw-agents ([#373](https://github.com/julianjab/ia-flow/issues/373)) ([8c28c23](https://github.com/julianjab/ia-flow/commit/8c28c23bfaf2e339df57923bb757ce882587996b))

## [2.37.0](https://github.com/julianjab/ia-flow/compare/v2.36.0...v2.37.0) (2026-11-10)


### Features

* **runner-v2:** avisar del conflicto con la base a cualquier task del board ([#371](https://github.com/julianjab/ia-flow/issues/371)) ([7240cbb](https://github.com/julianjab/ia-flow/commit/7240cbbd3c42954c04ac357abced3deab1eb4128))

## [2.36.0](https://github.com/julianjab/ia-flow/compare/v2.35.0...v2.36.0) (2026-11-05)


### Features

* **runner-v2:** notas por repo en el prompt de los agentes ([#370](https://github.com/julianjab/ia-flow/issues/370)) ([74d0d61](https://github.com/julianjab/ia-flow/commit/74d0d613a493414f4378c79e6c0a089bf670a5fb))


### Bug Fixes

* **shell:** git clone recibe la credencial de GitHub en bash_run ([#368](https://github.com/julianjab/ia-flow/issues/368)) ([18a5b51](https://github.com/julianjab/ia-flow/commit/18a5b511e816c6712160ddb84eb0f9777d81868f))

## [2.35.0](https://github.com/julianjab/ia-flow/compare/v2.34.0...v2.35.0) (2026-11-05)


### Features

* **menubar:** servicio «Host remoto» para levantar esta Mac como host de un runner ([#362](https://github.com/julianjab/ia-flow/issues/362)) ([33ef993](https://github.com/julianjab/ia-flow/commit/33ef9931163abe69dac2b9533911c342801eadef))
* **runner:** el asistente lee Slack (slack_read_thread, slack_channel_history) ([#365](https://github.com/julianjab/ia-flow/issues/365)) ([3408388](https://github.com/julianjab/ia-flow/commit/3408388fad0fbe1413159b3d8b29cf6d39fd24f9))


### Bug Fixes

* **menubar:** abrir pestañas de iTerm con write text, no como command ([#364](https://github.com/julianjab/ia-flow/issues/364)) ([331eea7](https://github.com/julianjab/ia-flow/commit/331eea73b795d110056fd49c76747c2ee5a86ac0))
* **provider-anthropic-api:** parear también las server tools, no sólo las llamadas MCP ([#366](https://github.com/julianjab/ia-flow/issues/366)) ([2dc7c24](https://github.com/julianjab/ia-flow/commit/2dc7c242da82827cc75c6a74e2bb87660a0fc893))
* **runner-v2:** destrabar una épica no la mueve a la columna de un hijo ([#367](https://github.com/julianjab/ia-flow/issues/367)) ([9c67810](https://github.com/julianjab/ia-flow/commit/9c67810df4b9da8b40897e1d1703769bc515a19c))

## [2.34.0](https://github.com/julianjab/ia-flow/compare/v2.33.0...v2.34.0) (2026-11-04)


### Features

* **github-tools:** request_changes_pull_request y retiro de cambios pedidos ([#360](https://github.com/julianjab/ia-flow/issues/360)) ([71c1fcc](https://github.com/julianjab/ia-flow/commit/71c1fccb9552f04e51aad3854eaf5c21953807ff))

## [2.33.0](https://github.com/julianjab/ia-flow/compare/v2.32.0...v2.33.0) (2026-11-04)


### Features

* aprobar el PR desde un gate y reviewer mudo por paso ([#358](https://github.com/julianjab/ia-flow/issues/358)) ([b81cbd8](https://github.com/julianjab/ia-flow/commit/b81cbd82f3c5794ee1cc935335ad8df1817f289c))

## [2.32.0](https://github.com/julianjab/ia-flow/compare/v2.31.0...v2.32.0) (2026-11-04)


### Features

* **menubar:** pedir otro código de GitHub mientras se espera la confirmación ([ab20345](https://github.com/julianjab/ia-flow/commit/ab2034541e7c0ea42c17157eddd247c70db614f4))


### Bug Fixes

* **menubar:** ⌘K abre el buscador en el popover y en la ventana ([428a875](https://github.com/julianjab/ia-flow/commit/428a8757699c5a0934c1970179636465f62ccb90))
* **menubar:** ⌘K desde un detalle muestra la búsqueda en vez de cerrarla ([99e9687](https://github.com/julianjab/ia-flow/commit/99e9687865c6894933e6a9c135c15c7b8947ce2b))
* **menubar:** el buscador toma el foco al abrirse ([c6b74d0](https://github.com/julianjab/ia-flow/commit/c6b74d0efe2efa0e51acbf4dbf7a2b71b7cdc161))
* **menubar:** el login de GitHub marca el código vencido en vez de esperar para siempre ([66216d8](https://github.com/julianjab/ia-flow/commit/66216d899009f9517ce27962b76173b93e663802))
* **menubar:** el pie de la ejecución pasa a dos filas si no entra ([f60fa29](https://github.com/julianjab/ia-flow/commit/f60fa29ae35b7254a171d6300a0bb5732db731fb))
* **menubar:** en tres columnas ⌘K no cierra el detalle ([34496f5](https://github.com/julianjab/ia-flow/commit/34496f51ae8a529a40eb75dc0540313e50d93266))
* que el límite secundario de GitHub no deje cards blocked ([#357](https://github.com/julianjab/ia-flow/issues/357)) ([58021ec](https://github.com/julianjab/ia-flow/commit/58021ec5ba00de72da31a47c5d3832bc811e661a))

## [2.31.0](https://github.com/julianjab/ia-flow/compare/v2.30.1...v2.31.0) (2026-10-28)


### Features

* **agent-engine:** supersedes — una pipeline deja sin efecto a otras que piden lo mismo ([#354](https://github.com/julianjab/ia-flow/issues/354)) ([4de713a](https://github.com/julianjab/ia-flow/commit/4de713a7996b153f1339a66b519e49d86ffcfc56))
* **runner-v2:** GET /metrics en Prometheus y el dashboard «costo y actividad» ([#353](https://github.com/julianjab/ia-flow/issues/353)) ([bf727ee](https://github.com/julianjab/ia-flow/commit/bf727ee3c38502b91a072ede4323179c7a0bc141))

## [2.30.1](https://github.com/julianjab/ia-flow/compare/v2.30.0...v2.30.1) (2026-10-28)


### Bug Fixes

* **agent-engine:** un mismo provider en varios candidatos, cada uno con su when ([#351](https://github.com/julianjab/ia-flow/issues/351)) ([d829345](https://github.com/julianjab/ia-flow/commit/d8293450b194e81a7fbc4be1a6c030ea55357dca))

## [2.30.0](https://github.com/julianjab/ia-flow/compare/v2.29.0...v2.30.0) (2026-10-27)


### Features

* **github-tools:** GithubTaskReader lee los archivos de un PR y el body de un issue ([b1c8220](https://github.com/julianjab/ia-flow/commit/b1c82207f87864c87892399f03671717ae2e8b38)), closes [#344](https://github.com/julianjab/ia-flow/issues/344)
* **github-tools:** issueText trae el título y el body de un issue ([6d53def](https://github.com/julianjab/ia-flow/commit/6d53defeacc9aa5b548087e5cae2dc4295606814)), closes [#345](https://github.com/julianjab/ia-flow/issues/345)
* **github-tools:** taskNews, el timeline de una task desde una fecha ([95c6980](https://github.com/julianjab/ia-flow/commit/95c6980a3d2170bbf7b0cac8d280de5736f37518)), closes [#346](https://github.com/julianjab/ia-flow/issues/346)
* **runner-v2:** childPrdOn: el aviso de un hijo refinado trae su título y su PRD ([0ff2a4b](https://github.com/julianjab/ia-flow/commit/0ff2a4bf099ace2ab2bdc85654e9a78f68cd5dc7)), closes [#345](https://github.com/julianjab/ia-flow/issues/345)
* **runner-v2:** issue.child_closed trae builtDependents, lo construido sobre el hijo ([ed678da](https://github.com/julianjab/ia-flow/commit/ed678dabe9d78256a6097eb9eb27a679790bceb2)), closes [#346](https://github.com/julianjab/ia-flow/issues/346)
* **runner-v2:** issue.related_merged a los PRDs cuya zona de impacto toca un PR mergeado ([91c8978](https://github.com/julianjab/ia-flow/commit/91c89786ae51b57fca1602609fb044cadc39b481)), closes [#344](https://github.com/julianjab/ia-flow/issues/344)
* **runner-v2:** item.blockersRefined y issue.blockers_refined para refinar sobre prerrequisitos refinados ([912df08](https://github.com/julianjab/ia-flow/commit/912df089ac3dfc3236f725778dd35ce7c3945f14)), closes [#349](https://github.com/julianjab/ia-flow/issues/349)
* **runner-v2:** task.news y task.lastRunAt: las novedades desde la última corrida ([35df4a9](https://github.com/julianjab/ia-flow/commit/35df4a9e1ff8f06e155c3ad402240c08076e67d8)), closes [#346](https://github.com/julianjab/ia-flow/issues/346)


### Bug Fixes

* **runner-v2:** resolve_task sin .refine en el input, que rompía Action.bind ([5968d41](https://github.com/julianjab/ia-flow/commit/5968d41fc395f63a2d6b37f781b2c115aa7bed9d)), closes [#349](https://github.com/julianjab/ia-flow/issues/349)

## [2.29.0](https://github.com/julianjab/ia-flow/compare/v2.28.0...v2.29.0) (2026-10-27)


### Features

* **agent-engine:** cancelar todo lo vivo de una task (ExecutionStore.cancel) ([940626b](https://github.com/julianjab/ia-flow/commit/940626b5fe1950ba9337fb143e8860172be03544))
* **llm-gateway:** bundle, imagen y setup de GCP para Cloud Run ([6fd0a38](https://github.com/julianjab/ia-flow/commit/6fd0a38030742ad5dc349a54056a5972af6a8b67))
* **runner-v2:** la bandeja no relanza una task tomada en local y stop cancela una pausada ([1d0b265](https://github.com/julianjab/ia-flow/commit/1d0b265d7049e7a52d570be7f4cf064636e5faec))
* **runner-v2:** soltar lo vivo de una task al tomarla en local (inbox.labels.local) ([9a32d47](https://github.com/julianjab/ia-flow/commit/9a32d472196e85af2d0cd8ea3090530df89a83e2))
* **runner-v2:** TaskDetail.activity.waiting explícito ([f1a08df](https://github.com/julianjab/ia-flow/commit/f1a08dfc65e8e86cad7ed561aaa1c7a348a1b37e))


### Bug Fixes

* **agent-engine:** con el store cerrado no arranca ni se retoma nada ([05ec62a](https://github.com/julianjab/ia-flow/commit/05ec62a6629bf41d59802c1239eda725af088a8a))
* **agent-engine:** el onError de un grupo parallel publica el motivo con el reporte del miembro que falló ([e25656c](https://github.com/julianjab/ia-flow/commit/e25656ceb96af2797200ab2b97c16aac2840a636))
* **agent-engine:** un agente que muere en el apagado no corre su onError ([f4d438b](https://github.com/julianjab/ia-flow/commit/f4d438b0d1d0403b585cbccd5d99ac998f648659))
* **agent-engine:** una ejecución que muere antes de guardar progreso re-despacha su evento al reiniciar ([5ca21f1](https://github.com/julianjab/ia-flow/commit/5ca21f1ddef1ffba1ec93400a42f79b3a25dbf04))
* **runner-v2:** la bandeja no pone en cola por dependencia a una card cuya columna no espera blockers ([466cc49](https://github.com/julianjab/ia-flow/commit/466cc49b6a53e52fbf254d49aadee1de48cbe473))
* **runner-v2:** la bandeja trata el escalamiento del custodio como una duda ([235b6e5](https://github.com/julianjab/ia-flow/commit/235b6e56bf53f80a9de8156f1a323073d3e35447))


### Performance Improvements

* **runner-v2:** la bandeja recuerda si la columna espera a los blockers mientras la card no cambie ([a57b401](https://github.com/julianjab/ia-flow/commit/a57b40179b9fbeff13a1fd916f5f3479dccf871e))

## [2.28.0](https://github.com/julianjab/ia-flow/compare/v2.27.1...v2.28.0) (2026-10-23)


### Features

* **menubar:** detalle de tarea con ruta de vuelta, por qué te necesita y pestañas ([88784c1](https://github.com/julianjab/ia-flow/commit/88784c1dc53e4d14c91e29b04adb220bcb24d574))
* **menubar:** la ventana ancha en tres columnas, con menú lateral y el detalle a la derecha ([a8ae67e](https://github.com/julianjab/ia-flow/commit/a8ae67ec3c2cbe4141f9bf9b270f9251159f9832))
* **menubar:** Para mí · En curso · Próximo, el runner arriba y el asistente al pie ([85df194](https://github.com/julianjab/ia-flow/commit/85df19492b49cad33f505b0176effaa8ce1c5789))
* **menubar:** Para mí con hero, deslizar a dos lados, orden, posponer y fijar ([b89f5de](https://github.com/julianjab/ia-flow/commit/b89f5deaf31e5e55913f55e39baa36862d06a580))
* **menubar:** Próximo sin nada afuera — todas las cards, el resto del board y los issues sin card ([732e9fd](https://github.com/julianjab/ia-flow/commit/732e9fd4c13c9b4f7feb28517c8d87ea897c4e9d))
* **runner-v2:** GET /api/board?closed=1 trae las cards cerradas del board ([3b316f6](https://github.com/julianjab/ia-flow/commit/3b316f62654abe5425e76a23c80b2a1e8162e415))
* **runner-v2:** GET /api/repos/issues trae los issues de los repos del catálogo sin card ([7bb7dd0](https://github.com/julianjab/ia-flow/commit/7bb7dd0cfba4874127e559e96e72bea4e5800e4c))
* **shared:** contrato de los issues de los repos del catálogo sin card ([e3a970e](https://github.com/julianjab/ia-flow/commit/e3a970e760a38943ed771880f310af7f96571e0b))
* **web:** «¿Por qué?» de una mejora abre el asistente con la mejora como contexto ([02eaf7c](https://github.com/julianjab/ia-flow/commit/02eaf7cc4dac71584795a722b43fdfc11e5a8e40))
* **web:** «Buscar en GitHub» sin salir de la app ([820cc03](https://github.com/julianjab/ia-flow/commit/820cc03bd4ad1efaaf32b4ea190d3565ae97955d))
* **web:** «Cerrados» en el resto del board ([742d9b7](https://github.com/julianjab/ia-flow/commit/742d9b74504aec3b1cfe23053c24b9166e629287))
* **web:** «Estado del runner» y «Logs del server», como en el menú de Mac ([74bebf5](https://github.com/julianjab/ia-flow/commit/74bebf5c4cca8132763178783d3c743f78e99bd9))
* **web:** «Lo primero» y «Después» se pliegan con un clic en su título ([f65c98d](https://github.com/julianjab/ia-flow/commit/f65c98d663b7a5e9ab8ca412ba85f58dae655c76))
* **web:** deslizar, posponer y fijar en las decisiones, y En los repos, sin card ([c93274e](https://github.com/julianjab/ia-flow/commit/c93274e2a11aa8172cf26d21bc1e9a59eb23b47c))
* **web:** el detalle de una tarea la mueve a otra columna del board ([c2f0f31](https://github.com/julianjab/ia-flow/commit/c2f0f3196d4440f0d1f6c5b9677d0a3a8329bcdd))
* **web:** el detalle dice a qué vista vuelve y por qué te necesita ([54dc7ed](https://github.com/julianjab/ia-flow/commit/54dc7edb61f8a8565cf85f1a42ef83085959c876))
* **web:** la bandeja en tres vistas: Para mí, En curso y Próximo ([541d1c7](https://github.com/julianjab/ia-flow/commit/541d1c7f649e863972796f7a87d7655ce056f447))
* **web:** las mejoras son filas cortas con su detalle en un sheet ([285c905](https://github.com/julianjab/ia-flow/commit/285c905139ebc3a0de2ef48bcdb05ca26e76f1fe))
* **web:** orden, fijadas y pospuestas de Para mí, y los issues de los repos ([6e952ba](https://github.com/julianjab/ia-flow/commit/6e952baeaad3846780fb515e6b70ee4ae78bcee4))
* **web:** Para mí, el detalle y las vistas con la forma de la maqueta ([d5e34a3](https://github.com/julianjab/ia-flow/commit/d5e34a3c7470fc97c55d2390ecb7e2e8ceaca681))
* **web:** SwipeRow se desliza a los dos lados ([783878c](https://github.com/julianjab/ia-flow/commit/783878ce27222af1feb80be15affe29a9907ad69))
* **web:** tokens v5, la paleta y la tipografía del menú de Mac ([cc73349](https://github.com/julianjab/ia-flow/commit/cc733491f23695426bd45b01a4dea884d1e25a4f))
* **web:** un número en «Toda la-haus» se busca en los repos del board y los más activos ([e02c2ac](https://github.com/julianjab/ia-flow/commit/e02c2ac71f803254c9c942aa8ee2d7d4a77b5ca6))


### Bug Fixes

* **menubar:** ⌘X ⌘C ⌘V ⌘A ⌘Z y ⇧⌘Z en los campos del popover ([dbf17ca](https://github.com/julianjab/ia-flow/commit/dbf17cac20e08a6fc5252f629b10fc9ebd065c1d))
* **menubar:** el detalle de una pregunta nombra la etapa de la ejecución, no el caso ([64b214b](https://github.com/julianjab/ia-flow/commit/64b214b497326446cb19c53e4193de5bc825ee19))
* **web:** cada PR de un grupo («Mergear 3 PRs») abre su detalle ([fe28b32](https://github.com/julianjab/ia-flow/commit/fe28b3254106119ee9e36b3ddde5d17e08148af1))
* **web:** el detalle como columna, la burbuja del asistente y el tema de una mejora ([f9f4f1c](https://github.com/julianjab/ia-flow/commit/f9f4f1c3a97d769515cd0f8e65a0fd5a93599799))
* **web:** el detalle de una mejora es una pantalla, no un modal ([5ddcbf2](https://github.com/julianjab/ia-flow/commit/5ddcbf2dbdc83a66ecc4a2a44520f04f603bf38c))
* **web:** las tareas de Todo y de «Lo podría ocupar» abren su detalle ([eece066](https://github.com/julianjab/ia-flow/commit/eece06681670cf0d0b7f2019dde06b4b1c71ad6a))
* **web:** plegado completo de «Lo primero», Posponer al final y el select con el estilo v5 ([f6a0eda](https://github.com/julianjab/ia-flow/commit/f6a0eda454c4f19e27c3bb674e633567922068ad))
* **web:** un PR o un cerrado en Buscar en GitHub dice por qué no entra al board ([feed19b](https://github.com/julianjab/ia-flow/commit/feed19bed82469edbbfa7620423c49511f518648))

## [2.27.1](https://github.com/julianjab/ia-flow/compare/v2.27.0...v2.27.1) (2026-10-23)


### Bug Fixes

* recuperación tras la muerte del proceso — checkpoint al despertar, retomar escalonado y «Reintentar» con el evento que abrió la ejecución ([#340](https://github.com/julianjab/ia-flow/issues/340)) ([42e6370](https://github.com/julianjab/ia-flow/commit/42e6370d7ea92cb6b8eafbb258256bdc3881c970))

## [2.27.0](https://github.com/julianjab/ia-flow/compare/v2.26.1...v2.27.0) (2026-10-23)


### Features

* **runner-v2:** stacking — tasks que avanzan sobre prerrequisitos construidos (PRs apilados) ([#337](https://github.com/julianjab/ia-flow/issues/337)) ([87cfbc4](https://github.com/julianjab/ia-flow/commit/87cfbc485a27392c79f3d58edd223d525e012de0))

## [2.26.1](https://github.com/julianjab/ia-flow/compare/v2.26.0...v2.26.1) (2026-10-23)


### Bug Fixes

* **agent-engine:** una corrida que espera lugar sobrevive al reinicio por su evento ([b09fddb](https://github.com/julianjab/ia-flow/commit/b09fddb210249baed45d2322dfffeef3be6e80d8))

## [2.26.0](https://github.com/julianjab/ia-flow/compare/v2.25.0...v2.26.0) (2026-10-22)


### Features

* **github-tools:** add_to_project no mueve una card que ya tiene columna y suma labels al entrar ([7ea31a3](https://github.com/julianjab/ia-flow/commit/7ea31a316359d7921bab58fc5770171fb85966d8))

## [2.25.0](https://github.com/julianjab/ia-flow/compare/v2.24.0...v2.25.0) (2026-10-22)


### Features

* **intake:** el merge de un PR avisa a los hermanos de la épica que quedaron en conflicto ([cc6baee](https://github.com/julianjab/ia-flow/commit/cc6baeea63a1a37ca70c9e3730156424e8141b54))
* **workspace:** publicar los commits locales que el agente no pudo pushear ([dd459e7](https://github.com/julianjab/ia-flow/commit/dd459e77f87b0d6a0a30e195da5d6478d79bf196))


### Bug Fixes

* **intake:** avisar sólo el conflicto que causó el merge, una vez por hermano ([b1548c0](https://github.com/julianjab/ia-flow/commit/b1548c04dbf84422bc89f99ff33ecb16165288e0))
* **intake:** reservar el aviso de conflicto antes de esperar a GitHub ([2b993b7](https://github.com/julianjab/ia-flow/commit/2b993b7e421654518dfed5a20d3225bd8c9da8e3))
* **provider-anthropic-api:** reintentar el overloaded_error que llega por el stream antes del contenido ([5418602](https://github.com/julianjab/ia-flow/commit/54186021e101d650b85702e05a0a475ba60d05a5))
* **provider-anthropic-api:** un solo presupuesto de reintentos entre el request y el stream ([a9f6894](https://github.com/julianjab/ia-flow/commit/a9f68949fa713ae079180b6c0a6e13cdd7018657))
* **workspace:** publicar sólo sobre una branch remota que existe, sin autosalvage ni la base ([14187f6](https://github.com/julianjab/ia-flow/commit/14187f69cc2b629385420cedb3a70f39407b9bf3))

## [2.24.0](https://github.com/julianjab/ia-flow/compare/v2.23.0...v2.24.0) (2026-10-22)


### Features

* **menubar:** el chip de la épica muestra su número y abre la épica con sus sub-issues ([424faf3](https://github.com/julianjab/ia-flow/commit/424faf3c1368b7a74990fdc4c2019d6691d2f756))
* **runner:** GET /api/tasks/:owner/:repo/:n/epic — la épica con todos sus sub-issues ([e81ff43](https://github.com/julianjab/ia-flow/commit/e81ff435784d8394173cfdc8321966d0ca3e3479))
* **web:** el chip de la épica muestra su número y abre la épica con sus sub-issues ([b6853d9](https://github.com/julianjab/ia-flow/commit/b6853d94cd0f357b8bb936a21bb0171d8edd24ae))

## [2.23.0](https://github.com/julianjab/ia-flow/compare/v2.22.0...v2.23.0) (2026-10-21)


### Features

* **menubar:** el PR en el detalle y quién bloquea a cada tarea, navegable ([f4ae2a5](https://github.com/julianjab/ia-flow/commit/f4ae2a5e5f11c672188fd05e1b52a05ab1007b84))
* **menubar:** filas cortas con acciones al deslizar, lo último que corrió y el pie del detalle en una fila ([ddf3aeb](https://github.com/julianjab/ia-flow/commit/ddf3aeb76e8b94a80857d8b490d3bee80a373a87))
* **web:** «Bloqueada por» abre esa tarea en el detalle y dice cuántas destraba ([a86e24c](https://github.com/julianjab/ia-flow/commit/a86e24cc5fdd1d24542fe96aeb612c1816d4ad35))
* **web:** bandeja v4.1 — franja del pipeline, «Del board» y sin caja alta ([29bb4f1](https://github.com/julianjab/ia-flow/commit/29bb4f121a107197c71fbd86884d4457d3cc4005))
* **web:** buscador en la bandeja, como el del menubar ([d4a5d16](https://github.com/julianjab/ia-flow/commit/d4a5d16785558bfc28a7a99043ab51276320c85e))
* **web:** Config, Webhooks, Runners y el login en el lenguaje v4.1 ([680c14c](https://github.com/julianjab/ia-flow/commit/680c14cabdec63032cd508fb10105394ff3fb086))
* **web:** el «atrás» del teléfono cierra lo de encima y los sheets se bajan arrastrando ([2364010](https://github.com/julianjab/ia-flow/commit/23640107f8301841f8cfe47f3acad6ee1e4697f6))
* **web:** el asistente en una caja, con la voz en un sheet y los pasos a la vista ([287250a](https://github.com/julianjab/ia-flow/commit/287250ad70db7a389e9652a23c7dc94a8d4660e7))
* **web:** el detalle de una tarea con pestañas y la acción fija al pie ([90c242e](https://github.com/julianjab/ia-flow/commit/90c242eb5a0ff7ef31e397a1f74c444bb53c2510))
* **web:** filas de «Después» más cortas, con las acciones al deslizar ([1b5a0c2](https://github.com/julianjab/ia-flow/commit/1b5a0c2957f2de7b8398392f338fcd26385a2cc9))
* **web:** la barra del detalle en una fila, con el resto tras «Más» ([1557068](https://github.com/julianjab/ia-flow/commit/15570685df2848af3a1a3385aa51c83858c63ef4))
* **web:** la pastilla de la Mac sólo con el portapapeles compartido desde mac-pulse ([992f827](https://github.com/julianjab/ia-flow/commit/992f827aa3dcdbbfee136df2d85c816eade26277))
* **web:** lo último que corrió en el estado del pipeline ([cbbc711](https://github.com/julianjab/ia-flow/commit/cbbc71121422c4bd99c5a1917d8188496ddefdfd))
* **web:** preguntarle al asistente desde el pie del detalle de una tarea ([4ce1fa7](https://github.com/julianjab/ia-flow/commit/4ce1fa7458213c5fa33466e77db3bb4e1557fc02))
* **web:** tab bar en el teléfono y el asistente como pestaña ([e54e3cd](https://github.com/julianjab/ia-flow/commit/e54e3cd0e4fc4430453bdc17fa8d94eb3482edfd))
* **web:** tocar una card de «Después» abre la tarea en grande ([d42766b](https://github.com/julianjab/ia-flow/commit/d42766b895d105435b35f50fecfaa92f3293f594))


### Bug Fixes

* **engine:** las mejoras de la retrospectiva de LaHaus — CI legible, ramas, reanudaciones y comentarios que no se pierden ([#332](https://github.com/julianjab/ia-flow/issues/332)) ([33f381f](https://github.com/julianjab/ia-flow/commit/33f381fa182aa064cc064d3d0980a2b2372c4109))
* **menubar:** el título del detalle en una línea; la ref y el PR van debajo del nombre ([30a7c43](https://github.com/julianjab/ia-flow/commit/30a7c43729bc79db62f0ee6937ea937f087fa25f))
* **web:** el «atrás» pasa de largo la entrada de un overlay que se desmontó abierto ([fa01bc2](https://github.com/julianjab/ia-flow/commit/fa01bc2c3b32aeaf1d2c3b0542a0df6c56012fd7))
* **web:** la bandeja con menos ruido en un teléfono ([7828366](https://github.com/julianjab/ia-flow/commit/7828366c6bbd163dda0a4992ddb923ad656bd975))
* **web:** la pregunta escrita en el detalle espera a que termine la respuesta en curso ([d4b8089](https://github.com/julianjab/ia-flow/commit/d4b8089a3e11c7838ce06b2937e72e3d1ebe5901))
* **web:** sin la flecha de detalle en las filas del teléfono ([be4c6c5](https://github.com/julianjab/ia-flow/commit/be4c6c53f10213f4abec77a7ae63d9d04c8359e7))

## [2.22.0](https://github.com/julianjab/ia-flow/compare/v2.21.3...v2.22.0) (2026-10-20)


### Features

* **web:** la web se instala como PWA (manifest, service worker e íconos) ([7f5e762](https://github.com/julianjab/ia-flow/commit/7f5e7624e537fdbacc78fe2b3ce847d39711d15d))
* **web:** pastilla con lo copiado en la Mac, en todas las pantallas ([ed1fb3b](https://github.com/julianjab/ia-flow/commit/ed1fb3b16e5ca7fecfed0f6bbe18bfbf6b002ab3))
* **web:** reenvía runners remotos bajo /&lt;nombre&gt; (IA_FLOW_PROXY_RUNNERS) ([74f01b5](https://github.com/julianjab/ia-flow/commit/74f01b52f96d6362cd4279968d74159138b5a1e6))


### Bug Fixes

* **agent-engine:** un objeto anidado que llega como string se repara antes de rechazar ([6e4db55](https://github.com/julianjab/ia-flow/commit/6e4db55c306fa1bfdd069e8e876613f55bdadc8f))

## [2.21.3](https://github.com/julianjab/ia-flow/compare/v2.21.2...v2.21.3) (2026-10-19)


### Bug Fixes

* **engine:** la revalidación de una task deja el tipo en minúsculas, como el intake ([4c27ee7](https://github.com/julianjab/ia-flow/commit/4c27ee7eb7424c556a1194d0fd69f17c1d2acfff))

## [2.21.2](https://github.com/julianjab/ia-flow/compare/v2.21.1...v2.21.2) (2026-10-19)


### Bug Fixes

* **inbox:** una duda del agente le gana a esperar otro issue ([d547ffe](https://github.com/julianjab/ia-flow/commit/d547ffec0aaa7b75395c2b21a71ffade9d058343))
* **menubar:** acciones nuevas con su nombre, y la cola también se puede preguntar ([219245c](https://github.com/julianjab/ia-flow/commit/219245c6277c4af8c1886a481112f170ee9f530d))

## [2.21.1](https://github.com/julianjab/ia-flow/compare/v2.21.0...v2.21.1) (2026-10-19)


### Bug Fixes

* **agent-engine:** el reporte de cierre con `with` vuelve a recibir el texto del modelo ([2e96e37](https://github.com/julianjab/ia-flow/commit/2e96e3732971fa7370bb31f881a1fd65f005f169))

## [2.21.0](https://github.com/julianjab/ia-flow/compare/v2.20.1...v2.21.0) (2026-10-19)


### Features

* **github-tools:** add_to_project acepta la columna en la que entra el issue ([e2b21d1](https://github.com/julianjab/ia-flow/commit/e2b21d1b6f47bb610899b1d959abaf8bbaff1658))
* **intake:** un sub-issue que cambia de columna avisa a su épica ([3f47cb8](https://github.com/julianjab/ia-flow/commit/3f47cb833bf94610c21908034845154c1cff411e))

## [2.20.1](https://github.com/julianjab/ia-flow/compare/v2.20.0...v2.20.1) (2026-10-19)


### Bug Fixes

* **agent-engine-definitions:** una salida con `with` no le deja input al modelo ([5a7cbe9](https://github.com/julianjab/ia-flow/commit/5a7cbe932098b4f7122f351682e60bc75048f293))

## [2.20.0](https://github.com/julianjab/ia-flow/compare/v2.19.0...v2.20.0) (2026-10-19)


### Features

* **menubar:** logs del server con estado de carga y recarga inmediata al cambiar de nivel ([f78600e](https://github.com/julianjab/ia-flow/commit/f78600eae09328c2792343970dd75c9cd515a7ad))


### Bug Fixes

* **inbox:** relanzar una task conserva su clave de ejecución ([c41d4ec](https://github.com/julianjab/ia-flow/commit/c41d4ec7bacde8f7b65516965314af5c197b128d))
* **menubar:** más contraste: base sólida bajo el material y la ventana en reposo al 85 % ([5d6bcc2](https://github.com/julianjab/ia-flow/commit/5d6bcc2a359ee529e1dc53aad9cace3a092d26bd))
* **provider-anthropic-api:** context editing apagado por default y sin turnos vacíos ([f34d139](https://github.com/julianjab/ia-flow/commit/f34d1398a2d475bcb08deba482edc268d7bcc190))

## [2.19.0](https://github.com/julianjab/ia-flow/compare/v2.18.0...v2.19.0) (2026-10-19)


### Features

* **inbox:** cerrar un PR de la tarea (close_pr) desde la bandeja y el asistente ([3ac2ea9](https://github.com/julianjab/ia-flow/commit/3ac2ea9ce8ca1f42316208d0957b2f99469383b1))
* **inbox:** comentar y re-ejecutar la etapa desde la bandeja y el asistente ([191bf1b](https://github.com/julianjab/ia-flow/commit/191bf1b0bbc7d14f5bf8bdc97ea15d156db1a257))
* **provider-anthropic-api:** acotar el contexto que se reenvía en cada vuelta ([de48648](https://github.com/julianjab/ia-flow/commit/de4864892daedcfc7e72cb44ccbd9bfbc18cad7f))


### Bug Fixes

* **github-tools:** sólo los PRs del repo del issue dan la rama de la task ([7deba0d](https://github.com/julianjab/ia-flow/commit/7deba0d28032739c7b6f9dccfabb36491349dc63))
* **github-tools:** una sola rama y un solo PR por task ([177dbef](https://github.com/julianjab/ia-flow/commit/177dbefee5cb767052be624d70c412f6c24ae34e))

## [2.18.0](https://github.com/julianjab/ia-flow/compare/v2.17.0...v2.18.0) (2026-10-19)


### Features

* **epic:** piezas del engine para orquestar épicas (child_closed, remove_blocked_by, node id de hijos) ([#319](https://github.com/julianjab/ia-flow/issues/319)) ([9b2d3ba](https://github.com/julianjab/ia-flow/commit/9b2d3ba9af8ed8f6c09832372c7881014a137117))


### Bug Fixes

* **menubar:** no cerrar la sesión de GitHub por renovaciones concurrentes ([4cb44e4](https://github.com/julianjab/ia-flow/commit/4cb44e4320f1add3438ca51c5418389ab5ea2af3))

## [2.17.0](https://github.com/julianjab/ia-flow/compare/v2.16.0...v2.17.0) (2026-10-17)


### Features

* **runner:** la mejora que se pide en el chat sale como issue propuesto, no como card de la bandeja ([9c1a9c1](https://github.com/julianjab/ia-flow/commit/9c1a9c110eeca5bb22c9662066b402863d1ef048))
* **runner:** un issue propuesto entra con el label de la columna de entrada de su board por labels ([0a35249](https://github.com/julianjab/ia-flow/commit/0a3524938411310a2fc9801a4a506009f83102bc))

## [2.16.0](https://github.com/julianjab/ia-flow/compare/v2.15.0...v2.16.0) (2026-10-17)


### Features

* **runner-v2:** el runner y los hosts borran los worktrees de un PR cerrado ([#314](https://github.com/julianjab/ia-flow/issues/314)) ([da14bb5](https://github.com/julianjab/ia-flow/commit/da14bb53255b97e49c75c9f95caf590f9f23c8b6))

## [2.15.0](https://github.com/julianjab/ia-flow/compare/v2.14.0...v2.15.0) (2026-10-17)


### Features

* **assistant:** voz, un solo asistente y mejoras con columna ([#312](https://github.com/julianjab/ia-flow/issues/312)) ([673cb01](https://github.com/julianjab/ia-flow/commit/673cb01da5c8fea11b67e70bc6ec3b0bbedd010e))

## [2.14.0](https://github.com/julianjab/ia-flow/compare/v2.13.0...v2.14.0) (2026-10-16)


### Features

* **engine:** tokens por modelo de una ejecución y los MCP que un agente no montó ([4c5e23b](https://github.com/julianjab/ia-flow/commit/4c5e23b260127bdf30d59bb0def756ba56ae3c03))
* mejoras propuestas sin una tarea de origen ([c02b12f](https://github.com/julianjab/ia-flow/commit/c02b12f2ee4fd6a9035131d3468e3730b9f0e949))
* **menubar:** «Por arrancar» mueve los Todo a una etapa y «Buscar en GitHub» agrega al board ([2524728](https://github.com/julianjab/ia-flow/commit/25247286562cf22f3b1fae91a5c2d4dfd12bf86b))
* **menubar:** cada agente de una ejecución en la bandeja y en «En vivo» ([d343346](https://github.com/julianjab/ia-flow/commit/d3433465a9413beeb28b8ae0168a7374bd6cc580))
* **menubar:** el asistente abre un issue y lo suma al board en la columna elegida ([d4dfbdf](https://github.com/julianjab/ia-flow/commit/d4dfbdf27ccdb2e977ade2aa502adaa645e7f066))
* **menubar:** el asistente propone mover, sumar al board y cambiar labels ([db1e1cc](https://github.com/julianjab/ia-flow/commit/db1e1cca0689fd58d382fa0b98d8e967d709b84a))
* **menubar:** la J de jabsolutions en la barra de menú ([b9a58e9](https://github.com/julianjab/ia-flow/commit/b9a58e99a9fd0212281eb821bddffe0f8e3e3ccc))
* **menubar:** la ventana queda casi transparente sin el mouse encima ([306de66](https://github.com/julianjab/ia-flow/commit/306de6660e8f86e69b65e5f9e6871af847983eae))
* **menubar:** pastilla «IA» junto al tile de la barra de menú ([19d723d](https://github.com/julianjab/ia-flow/commit/19d723dc0a50aba1bc52838f1b12ac65afc2cddc))
* **menubar:** worktree y acciones del board desde la búsqueda en GitHub ([c6ca8d1](https://github.com/julianjab/ia-flow/commit/c6ca8d10244ec10fcc02ae6d10a5fb7451ed893e))
* **runner:** cada agente de una ejecución en la bandeja y el detalle de una tarea ([4caa4f5](https://github.com/julianjab/ia-flow/commit/4caa4f5d7acdbfdd5c203002db31a0fec6969e8b))
* **runner:** el asistente arma un issue desde un texto y lo suma al board para refinar ([89eb802](https://github.com/julianjab/ia-flow/commit/89eb802ec4ba4bf6ac427d21f65523690ef289a7))
* **runner:** el asistente guarda una mejora nueva sin otra en la que basarla ([be9e3f5](https://github.com/julianjab/ia-flow/commit/be9e3f5367988045181fdf9768478c39dbd3d7e6))
* **runner:** el asistente propone mover una card, sumarla al board y cambiar labels ([6fd1953](https://github.com/julianjab/ia-flow/commit/6fd1953490b715e88ab2d367760f0525c4df610e))
* **runner:** el asistente sabe la hora, busca en todas las trazas y distingue agentes en paralelo ([c359d40](https://github.com/julianjab/ia-flow/commit/c359d40bfa61debaf74736f75382530d22df8315))
* **runner:** la config dice qué tiene cada agente y cada ejecución su costo estimado ([a199e5b](https://github.com/julianjab/ia-flow/commit/a199e5b45d32abc455f8b4b59b3121e45db0ff81))
* **runner:** poner y sacar labels de una card con el login de quien lo pide ([33be42d](https://github.com/julianjab/ia-flow/commit/33be42d88913507abd4565fa77939af5353466d7))
* **runner:** sumar un issue al board y mover una card de columna ([11e7ac1](https://github.com/julianjab/ia-flow/commit/11e7ac1e22b32014430b4854ac897be43305c67b))
* **web:** cada agente de una ejecución en paralelo con su estado ([be60e61](https://github.com/julianjab/ia-flow/commit/be60e610fe6b5d9bb48a9a4ba32fb278ed844584))
* **web:** el issue que propone el asistente se crea y se suma al board en la columna elegida ([b6dc474](https://github.com/julianjab/ia-flow/commit/b6dc474b89d41256a140960149f4c8f2c2d69ef1))
* **web:** la card de propuesta del asistente mueve, suma al board y cambia labels ([bbd53ca](https://github.com/julianjab/ia-flow/commit/bbd53cae5f21038b33238b9faa043d838c985c04))
* **web:** modelo, MCP y prompt de cada agente en /config, y costo de una ejecución ([35f3c03](https://github.com/julianjab/ia-flow/commit/35f3c036693e53a6013634c6512ef66d609bd894))
* **web:** mover los Todo a una etapa y agregar issues al board ([6026148](https://github.com/julianjab/ia-flow/commit/6026148e30c75d075d607a04b628b5cb59f388a4))


### Bug Fixes

* **menubar:** decodificar el failure de un agente como texto ([3b766d9](https://github.com/julianjab/ia-flow/commit/3b766d926f8ac648cb9e705a7aece9ae6500d2ea))
* **menubar:** la búsqueda en GitHub se repite al iniciar sesión ([7c9eb22](https://github.com/julianjab/ia-flow/commit/7c9eb220751c2beea2d42d127f09aded95087c43))
* **menubar:** no ofrecer reintentar un issue cuando no se sabe si se abrió ([c70fcbb](https://github.com/julianjab/ia-flow/commit/c70fcbb1d134628e4559e69370403fce3a6350b4))
* **runner:** agregar al board no mueve una card con agente y explica una columna fallida ([c823464](https://github.com/julianjab/ia-flow/commit/c82346448468acdbd2bc193573c17546cfc71f7b))

## [2.13.0](https://github.com/julianjab/ia-flow/compare/v2.12.1...v2.13.0) (2026-10-16)


### Features

* **menubar:** «¿Por qué?» le pasa el id de la mejora y relee la card al terminar cada respuesta ([fd54114](https://github.com/julianjab/ia-flow/commit/fd54114dabac4f17b7121b3b94db83d980e1c121))
* **runner:** el asistente ajusta una mejora propuesta o guarda otra, en vez de pegar el issue ([3694fb2](https://github.com/julianjab/ia-flow/commit/3694fb23f7c4c11f1c62fa900b5bb5d3ecbf725c))

## [2.12.1](https://github.com/julianjab/ia-flow/compare/v2.12.0...v2.12.1) (2026-10-16)


### Performance Improvements

* **runner:** la bandeja en lote y armada entre cambios (la base vive en EFS) ([#307](https://github.com/julianjab/ia-flow/issues/307)) ([fd1503c](https://github.com/julianjab/ia-flow/commit/fd1503c95158285c3ff3b9b3853cb25b4ea61ac3))

## [2.12.0](https://github.com/julianjab/ia-flow/compare/v2.11.1...v2.12.0) (2026-10-16)


### Features

* **menubar:** abrir el worktree de una tarea en iTerm con claude --worktree ([7047d03](https://github.com/julianjab/ia-flow/commit/7047d03c1701f9c8ce7f8eb01ed9eb38782bb9e6))
* **menubar:** el worktree se abre como pestaña de la ventana de iTerm del frente ([318532e](https://github.com/julianjab/ia-flow/commit/318532e101b31c86caec1cf694c35b8122419e31))
* **menubar:** las mejoras como botón al pie, junto a los logs, ambos más chicos ([033122a](https://github.com/julianjab/ia-flow/commit/033122a5ce3f263203d11da73bd73f5855adf57f))
* **menubar:** las mejoras propuestas en su pantalla, con un «¿Por qué?» al asistente ([a8d33cb](https://github.com/julianjab/ia-flow/commit/a8d33cb748321868b0f6dea8eafa8a3f89dbf629))
* **runner:** el asistente lee la tarea de su contexto aunque ya no esté en el board ([fb5fa73](https://github.com/julianjab/ia-flow/commit/fb5fa73eefc0339e7b6db8904bf23b3ed0e3de9f))


### Bug Fixes

* **providers:** el token de GitHub de un MCP se renueva en corridas largas y ante un 401 ([1cf6de4](https://github.com/julianjab/ia-flow/commit/1cf6de4cb248ace6697b5addf9c7fa45741e9978))

## [2.11.1](https://github.com/julianjab/ia-flow/compare/v2.11.0...v2.11.1) (2026-10-16)


### Performance Improvements

* **runner:** la bandeja al instante y en vivo; menubar por stream y búsqueda en GitHub aparte ([#303](https://github.com/julianjab/ia-flow/issues/303)) ([fbea5d0](https://github.com/julianjab/ia-flow/commit/fbea5d07de2c7920d97c96c707857f038a13fa5b))

## [2.11.0](https://github.com/julianjab/ia-flow/compare/v2.10.1...v2.11.0) (2026-10-15)


### Features

* **menubar:** «En vivo» — la traza de la ejecución de una tarea, paso a paso ([d197bec](https://github.com/julianjab/ia-flow/commit/d197bec429b09d8b72995bf69ae55bb8856f65e8))
* **menubar:** abrir en una ventana y el estado del runner ([174c83e](https://github.com/julianjab/ia-flow/commit/174c83efd866bd2b0332327ba451f1fdb095427f))
* **menubar:** buscador de tareas en la pestaña Runner ([437e59c](https://github.com/julianjab/ia-flow/commit/437e59c1422fcee2441bccbaab7735440706d031))
* **menubar:** búsqueda aproximada por texto ([a42a412](https://github.com/julianjab/ia-flow/commit/a42a412d99982e2e3b5ff0a98be813e0261c9de2))
* **menubar:** el buscador también busca en todos los repos de la organización ([3145494](https://github.com/julianjab/ia-flow/commit/31454946a391d68f0bfe28c8a335e0c19eb15635))
* **menubar:** filas de la bandeja más compactas y legibles ([67407dd](https://github.com/julianjab/ia-flow/commit/67407dd997d113ba4a8151c77209cf811c0e955e))
* **menubar:** la ventana, traslúcida como el popover ([47e0190](https://github.com/julianjab/ia-flow/commit/47e019038aa421541228cb5500d4fe614774da00))
* **menubar:** mejoras propuestas en la pestaña Runner ([d52a184](https://github.com/julianjab/ia-flow/commit/d52a184c8f4da6e9e5054ebb58e53ea207998bbd))
* **menubar:** pestaña Asistente y Runner como primera pestaña ([9b47467](https://github.com/julianjab/ia-flow/commit/9b47467023840736114884f09996df1db084a273))
* **menubar:** pestaña Runner con bandeja, épicas, acciones y logs del server ([2f5ee21](https://github.com/julianjab/ia-flow/commit/2f5ee21a32b497e51a69d12f3750be7967ce593b))
* **menubar:** recursos del runner y de sus hosts en «Estado del runner» ([34f3026](https://github.com/julianjab/ia-flow/commit/34f3026282743b85e15cdcecfbc82cbdaa06dd76))
* **menubar:** secciones de la bandeja colapsables ([1df7d80](https://github.com/julianjab/ia-flow/commit/1df7d8087511b48409f097ccca62ac4d61300dfc))
* **menubar:** tag de repo en cada tarea y selector de repo en el buscador ([d02ea21](https://github.com/julianjab/ia-flow/commit/d02ea21cf88e30fea2b38f167a086ecba958606b))
* **provider-remote:** el host manda sus recursos al runner (POST /v1/hosts/&lt;session&gt;/stats) ([dbeb4c7](https://github.com/julianjab/ia-flow/commit/dbeb4c7fb4421415c506e36233f68e8a3de86c98))
* **runner:** GET /api/logs con las últimas líneas del log del proceso ([59eb1f7](https://github.com/julianjab/ia-flow/commit/59eb1f72488eaf5951170cebb65a44ae3d687488))
* **runner:** GET /api/resources — memoria, disco, carga y worktrees del runner y sus hosts ([bad718f](https://github.com/julianjab/ia-flow/commit/bad718f782e99f922e535ee706ad040c201d2817))


### Bug Fixes

* **llm-gateway:** reenviar las betas del cliente en el protocolo nativo ([9e54426](https://github.com/julianjab/ia-flow/commit/9e544263112373680109e7027198c155e812e407))
* **menubar:** la traza de una ejecución sin duplicados y en orden ([a9b584d](https://github.com/julianjab/ia-flow/commit/a9b584dff6863da6f1f8f8788cc0c599ac96bcec))

## [2.10.1](https://github.com/julianjab/ia-flow/compare/v2.10.0...v2.10.1) (2026-10-15)


### Bug Fixes

* **provider-anthropic-api:** MCP por cliente propio (mcpTransport: client) + retrospectiva ([#300](https://github.com/julianjab/ia-flow/issues/300)) ([2752707](https://github.com/julianjab/ia-flow/commit/2752707d149c7dabd9684bd726b85a26ab03e88f))

## [2.10.0](https://github.com/julianjab/ia-flow/compare/v2.9.0...v2.10.0) (2026-10-15)


### Features

* ícono propio de ia-flow (refine › build › review) en la web, el menubar y la app de escritorio ([dab6882](https://github.com/julianjab/ia-flow/commit/dab688279c7012de9a55c700c320bde4a5c1864e))
* **menubar:** app de barra de menú para levantar web, gateway y runner ([2ae5fa6](https://github.com/julianjab/ia-flow/commit/2ae5fa62f238dead7ea582102e3cb4c58e81b8fb))
* **menubar:** cerrar con señales limpia los procesos y se adoptan los huérfanos de todos los servicios ([5cf45da](https://github.com/julianjab/ia-flow/commit/5cf45da16834732de77eaca952359c0e48e22d1f))
* **menubar:** crear túneles de julianjab.link desde el menú en vez de tenerlos fijos ([2c511fa](https://github.com/julianjab/ia-flow/commit/2c511fa4a29fc644d68d3d11de60d7ede4995384))
* **menubar:** detener o borrar un túnel borra también su registro DNS ([e98a63a](https://github.com/julianjab/ia-flow/commit/e98a63ae8e99d3e2d2a1f2a587b974cf9a8b668e))
* **menubar:** detener un túnel ya no borra su DNS; sólo «Borrar túnel» lo hace ([58af04f](https://github.com/julianjab/ia-flow/commit/58af04f2b2080ea3f260d8c9e03f6054d0501874))
* **menubar:** elegir el puerto del túnel entre los puertos en escucha ([f1d4d94](https://github.com/julianjab/ia-flow/commit/f1d4d94783b9bd6d071acc2fa502da4b88857e34))
* **menubar:** ícono de la marca jabsolutions en la barra de menú, el popover y el .app ([2f43092](https://github.com/julianjab/ia-flow/commit/2f430929ce1156b7dff7b0dd7778808052423fe3))
* **menubar:** ícono de rama git que termina en un destello de IA ([3557187](https://github.com/julianjab/ia-flow/commit/3557187840307e970c26cb110e3f72babc114b36))
* **menubar:** ícono propio de pipeline en la barra de menú ([7dde9c6](https://github.com/julianjab/ia-flow/commit/7dde9c6051586ed82a794f0ad04be9e65b3167b2))
* **menubar:** la web corre en modo normal (build + preview) y el sondeo de puertos cubre IPv6 ([9fa3758](https://github.com/julianjab/ia-flow/commit/9fa37583ce555d18d15de32b8643179c45f391ee))
* **menubar:** LaunchAgent para que la app arranque con la sesión ([d6e8f49](https://github.com/julianjab/ia-flow/commit/d6e8f49a4a83d86b50f57dec97a3bada7de1d3f3))
* **menubar:** popover SwiftUI con tarjetas, switches y formulario de túnel (estilo toolbox) ([e90eb02](https://github.com/julianjab/ia-flow/commit/e90eb020ea54c773be842692d40ee33a3c826233))
* **menubar:** servicios detached (Grafana/OTel, proxy OTLP) y logs en iTerm ([d988d96](https://github.com/julianjab/ia-flow/commit/d988d9696f8ac80475ba386b16a7d2e2a0de6b5e))
* **menubar:** túneles de Cloudflare como servicios de launchd ([5ce851e](https://github.com/julianjab/ia-flow/commit/5ce851e8d0f86a59e4daacc368ceca5a454f4743))
* **runner-v2:** un PR sin issue puede ser su propia task (e2e sobre cualquier PR) ([#299](https://github.com/julianjab/ia-flow/issues/299)) ([8b30cdb](https://github.com/julianjab/ia-flow/commit/8b30cdb90c464cc7fe72c5d0a654b61ad655f16d))


### Bug Fixes

* **github-tools:** el CI cuenta la última corrida de cada check y un cancelado no es rojo ([#298](https://github.com/julianjab/ia-flow/issues/298)) ([3c7cf87](https://github.com/julianjab/ia-flow/commit/3c7cf87ec214de88a139ff3f6c4bded00d5c6898))
* **menubar:** --icon siempre termina el proceso y sale con 1 si no pudo escribir el PNG ([3aabd60](https://github.com/julianjab/ia-flow/commit/3aabd602ecacb0f10c2286c15d28e39fe246d925))
* **menubar:** «Reiniciar todo» sólo reinicia lo que está corriendo ([a94ba0b](https://github.com/julianjab/ia-flow/commit/a94ba0b9f7e96a98b80e4f4efdd13d49b3fe6f83))
* **menubar:** borrar un túnel que se está deteniendo espera a que cierre ([ca0ea48](https://github.com/julianjab/ia-flow/commit/ca0ea4808e08da102cc0cefabe4e873c309efbbc))
* **menubar:** build.sh --login espera a que launchd desregistre la app antes de recargarla ([36dd77b](https://github.com/julianjab/ia-flow/commit/36dd77b727bc0a0e97ce2eaa6559694aefca67c7))
* **menubar:** crear el túnel de verdad y no pisar un DNS existente sin preguntar ([2dc8abf](https://github.com/julianjab/ia-flow/commit/2dc8abfd4d29ef1244ad26e70aba8661694ba706))
* **menubar:** iniciar el proxy OTLP aunque el LaunchAgent ya esté cargado ([b9e11b2](https://github.com/julianjab/ia-flow/commit/b9e11b24bee0b32f0f903a0004a7a9114b7a2d79))
* **menubar:** la confirmación de reapuntar o exponer vale sólo para el host o puerto confirmado ([fa487a0](https://github.com/julianjab/ia-flow/commit/fa487a0e9bcda177ce3e61d64c74cde81a332cc7))
* **menubar:** la web acepta los subdominios de julianjab.link para que un túnel no dé 403 ([38a71d9](https://github.com/julianjab/ia-flow/commit/38a71d961edb8bb23307402a5f41342d32f796b7))
* **menubar:** no editar el formulario de túnel mientras se consulta el DNS ([f23eaab](https://github.com/julianjab/ia-flow/commit/f23eaab1d0c3f1d8b9e52a76cf3d896c8f45e099))
* **menubar:** no resucitar servicios borrados y respetar el código de salida del comando detached ([754f703](https://github.com/julianjab/ia-flow/commit/754f7030f7d39124ebc25b8e2b4d580640818d15))
* **menubar:** reapuntar el DNS sólo en el primer inicio y no contar un timeout de dig como registro ([058867b](https://github.com/julianjab/ia-flow/commit/058867bc34c3caab99114c750548e0735230d6ac))
* **menubar:** reconocer el huérfano de un comando encadenado con && ([38175e3](https://github.com/julianjab/ia-flow/commit/38175e35a75687e4cf1ad9be4398cafde13ca4c7))
* **menubar:** reconocer los túneles que lanzó otra instancia de la app ([74e7ff4](https://github.com/julianjab/ia-flow/commit/74e7ff4b39e40fc93c60ed2a0debaeb47913311b))
* **menubar:** route dns con config propio para que el CNAME apunte al túnel nuevo ([269350a](https://github.com/julianjab/ia-flow/commit/269350a4829813d0a68589214070fe0a791875c5))
* **menubar:** un services.json mal escrito no se pisa con los defaults ([f797c52](https://github.com/julianjab/ia-flow/commit/f797c52e41ef45cacb1e84bc40c59600f5caf943))
* **menubar:** un servicio con deleteCommand en services.json no se carga dos veces ([8b47968](https://github.com/julianjab/ia-flow/commit/8b47968ede3fce8b6160ebe984e9993ca9caa9bc))
* **menubar:** una instancia aislada no adopta ni detiene procesos reales ([9ead7b2](https://github.com/julianjab/ia-flow/commit/9ead7b2d7935134040cafa4468efc08684593f25))
* **web:** el título de lo que corre o espera a otra tarea abre su detalle ([b56cdae](https://github.com/julianjab/ia-flow/commit/b56cdaed7d6fd7ed307207572012459c403104d0))

## [2.9.0](https://github.com/julianjab/ia-flow/compare/v2.8.0...v2.9.0) (2026-10-13)


### Features

* **llm-gateway:** acepta el token también como x-api-key ([42a39e2](https://github.com/julianjab/ia-flow/commit/42a39e2d314fa17089f5059e4a442340b03bbf58))
* **llm-gateway:** el arranque informa qué opciones están activas ([ba290da](https://github.com/julianjab/ia-flow/commit/ba290da817268cb203d53f9d1add1d48728518c7))
* **llm-gateway:** el system del cliente Anthropic y el nuestro salen como dos bloques ([808f91e](https://github.com/julianjab/ia-flow/commit/808f91eb17618903d8a10bb08bb277b0cb822f93))
* **llm-gateway:** LLM_GATEWAY_DROP_SAMPLING descarta temperature y top_p ([2672c36](https://github.com/julianjab/ia-flow/commit/2672c360d9adf7780c27d9f8afaf2617108dd944))
* **llm-gateway:** LLM_GATEWAY_LOG_BODY imprime el body crudo de cada chat completion ([e1fbb52](https://github.com/julianjab/ia-flow/commit/e1fbb5241b5ca9ec4bcab95be78df8a2c635066f))
* **llm-gateway:** LLM_GATEWAY_LOG_BODY imprime el request completo antes de la auth ([57678ce](https://github.com/julianjab/ia-flow/commit/57678ce8dba58af1298aa4dcc9b1eab01912fe76))
* **llm-gateway:** LLM_GATEWAY_LOG_BODY imprime el request real hacia Anthropic ([06f3a53](https://github.com/julianjab/ia-flow/commit/06f3a538107915cc8873e166068690ec439150d0))
* **llm-gateway:** LLM_GATEWAY_LOG_BODY imprime también el body traducido hacia Anthropic ([9b30863](https://github.com/julianjab/ia-flow/commit/9b308638b367bc972291ea278a94bd3317d2d5f7))
* **llm-gateway:** loguea cada chat completion, sus errores y los tokens inválidos ([95de649](https://github.com/julianjab/ia-flow/commit/95de649132ad1f500950c912b5594cf7d93c8388))
* **llm-gateway:** loguea qué headers y credenciales llegan en cada request ([981803b](https://github.com/julianjab/ia-flow/commit/981803b13334e824252782d9fe8d32590f8d9488))
* **llm-gateway:** protocolo nativo de Anthropic con x-api-key y SSE reenviado ([3930dc7](https://github.com/julianjab/ia-flow/commit/3930dc71f49be54f0f64afaac24a4086980fc96c))
* **llm-gateway:** system prompt opcional desde LLM_GATEWAY_SYSTEM_PROMPT ([73df5a3](https://github.com/julianjab/ia-flow/commit/73df5a3a858a691bb58dec2814624740a69e265e))
* **provider-anthropic-api:** AnthropicClient.forward devuelve la Response cruda ([0f3f63c](https://github.com/julianjab/ia-flow/commit/0f3f63c01be4ef900869f2683ea8132d9c6ef539))
* **provider-anthropic-api:** onRequest informa url, headers y body de cada intento ([e411ec8](https://github.com/julianjab/ia-flow/commit/e411ec8efdb3f8d47388c8e76611ee42b42fe429))


### Bug Fixes

* **llm-gateway:** agrega el sink de consola, sin él no se imprimía ningún log ([4d3fd66](https://github.com/julianjab/ia-flow/commit/4d3fd662fde5418cbd131cd8e8aaec3cdba69ca4))
* **provider-anthropic-api:** reintentar el 400 de un MCP que no respondió ([9676013](https://github.com/julianjab/ia-flow/commit/9676013ee60c264bf164fdb9c05cbc86c78a929c))
* **runner-v2:** retomar lo interrumpido recién con el servidor escuchando ([2a32d34](https://github.com/julianjab/ia-flow/commit/2a32d34327a99b0ebf7adf5997e6bd5aad8ac0b9))

## [2.8.0](https://github.com/julianjab/ia-flow/compare/v2.7.0...v2.8.0) (2026-10-13)


### Features

* **llm-gateway:** gateway local compatible con OpenAI que responde con Claude ([02d6b92](https://github.com/julianjab/ia-flow/commit/02d6b9276d7e15b1bf07bd83a098766e05c77c49))


### Bug Fixes

* **llm-gateway:** ignora opcionales en null y recorta temperature a 1 ([095dfd0](https://github.com/julianjab/ia-flow/commit/095dfd052e84d6894331d3002c380de19be97c69))
* **llm-gateway:** tool_choice none conserva las tools y manda tool_choice none ([0bd58dd](https://github.com/julianjab/ia-flow/commit/0bd58dd204d8c47457bf9c33925bd8003fb7578c))
* **shell-tools:** tope de memoria por comando de bash_run ([#294](https://github.com/julianjab/ia-flow/issues/294)) ([ad4e9df](https://github.com/julianjab/ia-flow/commit/ad4e9dfa39f99c5741fc041880f7d07898641e0e))

## [2.7.0](https://github.com/julianjab/ia-flow/compare/v2.6.0...v2.7.0) (2026-10-08)


### Features

* la bandeja como cola de decisiones ordenada por palanca ([#292](https://github.com/julianjab/ia-flow/issues/292)) ([c93ccd2](https://github.com/julianjab/ia-flow/commit/c93ccd24ff3d51f192f137efbbb40b31aa88b233))

## [2.6.0](https://github.com/julianjab/ia-flow/compare/v2.5.1...v2.6.0) (2026-10-07)


### Features

* **agent-engine:** una pipeline que esperó su turno vuelve a pasar su when contra la card actual ([#289](https://github.com/julianjab/ia-flow/issues/289)) ([c922f46](https://github.com/julianjab/ia-flow/commit/c922f4603bc3a9652a308da8c50645818fa2c540))
* **shell-tools:** gh de sólo lectura con credencial en bash_run ([#291](https://github.com/julianjab/ia-flow/issues/291)) ([b9b7d97](https://github.com/julianjab/ia-flow/commit/b9b7d97bc45e2e7f3c7b6a195b66ee4e0b830575))
* **web:** las ejecuciones de una tarea, cada una con su traza, y los eventos enlazados ([#288](https://github.com/julianjab/ia-flow/issues/288)) ([bea585e](https://github.com/julianjab/ia-flow/commit/bea585ed80c3797e8fee62a9c50c9b1ab8c97bfc))

## [2.5.1](https://github.com/julianjab/ia-flow/compare/v2.5.0...v2.5.1) (2026-10-06)


### Bug Fixes

* **provider-anthropic-api:** llamadas MCP pendientes y pause_turn según la doc de server tools ([#286](https://github.com/julianjab/ia-flow/issues/286)) ([9d6697b](https://github.com/julianjab/ia-flow/commit/9d6697b6e348e1e95aae74d424d189eb99395201))

## [2.5.0](https://github.com/julianjab/ia-flow/compare/v2.4.0...v2.5.0) (2026-10-06)


### Features

* **provider-anthropic-cli:** disallowedTools por provider, con default por modo ([#282](https://github.com/julianjab/ia-flow/issues/282)) ([79e4680](https://github.com/julianjab/ia-flow/commit/79e4680fb5dd232dc2d2b29afe63cac3d6ce6889))
* **provider-remote:** el host corre la corrida con su propio provider ([#283](https://github.com/julianjab/ia-flow/issues/283)) ([9424534](https://github.com/julianjab/ia-flow/commit/9424534955c8f3a9170200286cb6977971999bff))
* **runner-v2:** retrospectiva builtin al mergear el PR de una tarea ([#285](https://github.com/julianjab/ia-flow/issues/285)) ([68e22c9](https://github.com/julianjab/ia-flow/commit/68e22c95924848b85aac67be93b976f14ab0f4bd))

## [2.4.0](https://github.com/julianjab/ia-flow/compare/v2.3.0...v2.4.0) (2026-10-06)


### Features

* **runner-v2:** --issue corre el flujo de un issue real desde la CLI ([#279](https://github.com/julianjab/ia-flow/issues/279)) ([d3e5639](https://github.com/julianjab/ia-flow/commit/d3e5639bb53d25e79564f42167e301360b894457))


### Bug Fixes

* **agent-engine:** un agente espera a su host remoto en vez de fallar ([#280](https://github.com/julianjab/ia-flow/issues/280)) ([e9d1109](https://github.com/julianjab/ia-flow/commit/e9d110997328deaf7828ee0316e6d8389fceb7e2))

## [2.3.0](https://github.com/julianjab/ia-flow/compare/v2.2.0...v2.3.0) (2026-10-05)


### Features

* **agent-engine:** grupos parallel — varios agentes a la vez con veredicto combinado ([#275](https://github.com/julianjab/ia-flow/issues/275)) ([653ad0d](https://github.com/julianjab/ia-flow/commit/653ad0ddd86547ea27ac4657df2a309ded8e3375))
* **agent-engine:** maxRuns — tope de corridas por task, contado por el engine ([#276](https://github.com/julianjab/ia-flow/issues/276)) ([911888e](https://github.com/julianjab/ia-flow/commit/911888e38ecb04eedd4771c4ce3ead84540684f7))
* **github-tools:** el refiner puede absorber la descripción original en su PRD ([#272](https://github.com/julianjab/ia-flow/issues/272)) ([46891ab](https://github.com/julianjab/ia-flow/commit/46891ab84b14a025e8f2af606f8e0daf23064e08))
* **runner-v2:** el host trabaja en el carril y borra el worktree al terminar la corrida ([#278](https://github.com/julianjab/ia-flow/issues/278)) ([acdd5c8](https://github.com/julianjab/ia-flow/commit/acdd5c87652b20a896b87dbccf45202416447641))
* **workspace:** un worktree por carril para los miembros de un grupo parallel ([#277](https://github.com/julianjab/ia-flow/issues/277)) ([556c114](https://github.com/julianjab/ia-flow/commit/556c11460dfdede0f66d8b30752a3bdd63bb5dbc))

## [2.2.0](https://github.com/julianjab/ia-flow/compare/v2.1.0...v2.2.0) (2026-10-02)


### Features

* dashboard por runner — el runner publica hechos y acciones, la web decide la bandeja ([#269](https://github.com/julianjab/ia-flow/issues/269)) ([411ff8b](https://github.com/julianjab/ia-flow/commit/411ff8b9ae3b45511e23d7a03027f746ea37bf3c))

## [2.1.0](https://github.com/julianjab/ia-flow/compare/v2.0.0...v2.1.0) (2026-10-02)


### Features

* **runner-v2:** boards de cuenta personal y eventos issues en el intake ([#259](https://github.com/julianjab/ia-flow/issues/259)) ([3630cd9](https://github.com/julianjab/ia-flow/commit/3630cd9decb2a4c9ef700ae39c297663f8fa0f09))
* **runner-v2:** un Board por proyecto — Project v2 o issues con el estado en labels ([#267](https://github.com/julianjab/ia-flow/issues/267)) ([e5198ef](https://github.com/julianjab/ia-flow/commit/e5198efc6c78240eb600855558d750b449c755af))

## [2.0.0](https://github.com/julianjab/ia-flow/compare/v1.12.2...v2.0.0) (2026-10-01)


### ⚠ BREAKING CHANGES

* the runner bundle is runner-v2; a v1 runner.yaml does not boot.

### Features

* **rules:** permitir on: tipo.action, sin necesitar when para el action ([93e95b3](https://github.com/julianjab/ia-flow/commit/93e95b3f571c893d0f7c63f0adadd306ffdef72e))
* runner-v2 replaces the v1 server (v2.0.0) ([#256](https://github.com/julianjab/ia-flow/issues/256)) ([e89faf4](https://github.com/julianjab/ia-flow/commit/e89faf42ea2808b3bf280fc87307ed49a2a9b019))
* **v2:** add Condition and Rule classes ([529f8c8](https://github.com/julianjab/ia-flow/commit/529f8c8ff0d20d6711aa614494ea6f7cfc1a38ff))
* **v2:** add DomainEvent and EventBus classes ([229c0d7](https://github.com/julianjab/ia-flow/commit/229c0d74d4922ccf4898172b3c97e741343641e2))
* **v2:** add EventCatalog to type payloads per DomainEvent type ([bef5617](https://github.com/julianjab/ia-flow/commit/bef561756f7550821737e4d42135fd2f2919e2de))
* **v2:** add infra/ ports for the remaining I/O boundaries and implement up to them ([71bef71](https://github.com/julianjab/ia-flow/commit/71bef7170de681d2bd9635459e772721840f6167))
* **v2:** add Provider/Workspace/ExecutionLog/PendingTask, fold checkpoint into AgentRunEntity ([513fbca](https://github.com/julianjab/ia-flow/commit/513fbcafd11bc9eb3d6679130914816cd454d03f))
* **v2:** add Step/Agent/Action/Engine engine classes ([bbf5c15](https://github.com/julianjab/ia-flow/commit/bbf5c15d738a6b0e144ef404fe72c9d834d73ae9))
* **v2:** add Task/Project/Repo domain entities ([afb30d3](https://github.com/julianjab/ia-flow/commit/afb30d376b185733044517b14664a5157ca9c65b))
* **v2:** add Tool catalog, split execution (Provider) from declaration (Agent.tools) ([d5bfc15](https://github.com/julianjab/ia-flow/commit/d5bfc1524d44f5d6e267dde425f8ece06a98e41d))
* **v2:** complete Task/Project/Repo fields against v1 schemas ([8ce3a09](https://github.com/julianjab/ia-flow/commit/8ce3a09081d4736d9e8ee394bd7d053bf0cf9cce))
* **v2:** extract Conditional base for the when/whenText pattern ([d0d88e5](https://github.com/julianjab/ia-flow/commit/d0d88e5a4e7b7450d66bd26300a8b64ba2c5c02b))
* **v2:** implement catalogs, Provider defaults, and the Do layer (AgentAction/RefAction/EmitAction) ([92276f4](https://github.com/julianjab/ia-flow/commit/92276f48a157a50de6f767ab32947733f0054e50))
* **v2:** implement Pipeline.matches/execute and Engine.register/start/dispatch ([1b5c301](https://github.com/julianjab/ia-flow/commit/1b5c301690183b3fcaed3dcc3fec884cf663b064))
* **v2:** implement pure-logic methods across Condition/EventBus/Execution/Project/Agent/Tool ([accfd33](https://github.com/julianjab/ia-flow/commit/accfd338859d3b02b42714b0637a7d75f30ac29c))
* **v2:** model Execution as the in-flight instance of a running Do ([4eed622](https://github.com/julianjab/ia-flow/commit/4eed622808316f98b8b5a4e668e92ecf11c4c525))
* **v2:** model Rule.do as 5 referenced RuleAction variants ([7922908](https://github.com/julianjab/ia-flow/commit/79229083f7a79b680959300b39f93e483d05b4be))
* **v2:** thread WorkspacePlan from Agent.execute into verifyWorktree ([7f4d2e4](https://github.com/julianjab/ia-flow/commit/7f4d2e462b0a97bd0c0ef4ef2d44034f314e917a))
* **v2:** wire ExecutionRegistry into dispatch and chain agent output schema ([67478de](https://github.com/julianjab/ia-flow/commit/67478dea0b44b506b8b2bae1ace56428cbfb5976))


### Bug Fixes

* **mcp:** open the daemon MCP connection for terminal agents with disk-only tools ([8caaa58](https://github.com/julianjab/ia-flow/commit/8caaa5874f3e31ef50ea9176a6d7f3e149133d40))
* **release:** keep the runner state on the volume, and build the release bundle in CI ([#257](https://github.com/julianjab/ia-flow/issues/257)) ([e9bf484](https://github.com/julianjab/ia-flow/commit/e9bf484a58cf57e173a88fc1900a4e7a7db22b12))
* **rules:** remove duplicate onMatchesEvent export in barrel ([3729a56](https://github.com/julianjab/ia-flow/commit/3729a567220b84ffa9e896fa414bbfebdf101651))
* **v2:** cap event-derivation depth, apply project rule overrides ([a6b16b2](https://github.com/julianjab/ia-flow/commit/a6b16b25b0a194dd8101e72e95b6ae214c8f478d))
* **v2:** give DomainEvent a unique id, add derive() for causationId ([d1de451](https://github.com/julianjab/ia-flow/commit/d1de451da8857e26491de287ffa2bd8a590ded60))
* **v2:** give DomainEvent its own scope field ([53dad60](https://github.com/julianjab/ia-flow/commit/53dad603da1f68069a5c9526395e6e3c7c52e57a))
* **v2:** run verify before finalize, funnel failures to error exit ([0625d4d](https://github.com/julianjab/ia-flow/commit/0625d4dc97d15a777fb42927a260d6da70f8790c))
* **v2:** thread the caught error into Agent.finalize ([f211dda](https://github.com/julianjab/ia-flow/commit/f211ddaf5f5e91d2392fa0edb90c036c3fba9ad8))
* **web:** cap entries del panel de logs live para evitar lag de input ([762f664](https://github.com/julianjab/ia-flow/commit/762f66436781874de371ef316b38e7169d2d673d))

## [1.12.2](https://github.com/julianjab/ia-flow/compare/v1.12.1...v1.12.2) (2026-09-24)


### Bug Fixes

* **agent-engine:** defer/skip redispatch of the same rule within a short cooldown ([#247](https://github.com/julianjab/ia-flow/issues/247)) ([b1431a3](https://github.com/julianjab/ia-flow/commit/b1431a3ab5767a09b994ffed4f6d5c03d496c26d))
* **desktop:** avisar explícitamente si otra instancia empaquetada ocupa el puerto de dev ([74ede94](https://github.com/julianjab/ia-flow/commit/74ede94ebc49c5bedbccf56e2de90756057f7dcf))
* **issue-sources:** paginate GitHub Projects v2 items fetch ([#251](https://github.com/julianjab/ia-flow/issues/251)) ([3e2d772](https://github.com/julianjab/ia-flow/commit/3e2d772db2920496e5f248a313563d87b5d70d4b))
* **server:** stop mock.module(container.js) from leaking across test files ([#252](https://github.com/julianjab/ia-flow/issues/252)) ([45daa4a](https://github.com/julianjab/ia-flow/commit/45daa4a1fc0df906457a7d2b5b4d7b5d9634578d))
* **tools:** always pair a dangling server-tool call, even with a parallel client tool_use ([78730ad](https://github.com/julianjab/ia-flow/commit/78730ad55d84ff979990f7af3876f74e3a513a0b))
* **tools:** derive the deferred-server-tool drain guard from history, not a flag ([e962bbe](https://github.com/julianjab/ia-flow/commit/e962bbe001909daa01e6bd9daef9bb72d2a6a9fc))
* **tools:** don't drain injected messages while a server-tool call is deferred to the next request ([b5d1c56](https://github.com/julianjab/ia-flow/commit/b5d1c56ef858bde75639db6ec01ca10e8dfcfb2b))
* **tools:** make the deferred-server-tool drain test actually exercise the skip ([5c4a88f](https://github.com/julianjab/ia-flow/commit/5c4a88f746076ca0b413d13068d7d72e7d29f611))

## [1.12.1](https://github.com/julianjab/ia-flow/compare/v1.12.0...v1.12.1) (2026-09-15)


### Bug Fixes

* **tools:** evitar 400 de assistant-message prefill al reintentar pause_turn ([#245](https://github.com/julianjab/ia-flow/issues/245)) ([89ac489](https://github.com/julianjab/ia-flow/commit/89ac4893f835f3670f76584be21c79c2d1d4ef9c))

## [1.12.0](https://github.com/julianjab/ia-flow/compare/v1.11.1...v1.12.0) (2026-09-14)


### Features

* **desktop:** panel de procesos locales (server, web, agent-hosts) ([#244](https://github.com/julianjab/ia-flow/issues/244)) ([2e483b1](https://github.com/julianjab/ia-flow/commit/2e483b1a875a40ed9a3b51d5e7154618da3c38cf))


### Bug Fixes

* **agent-host:** cablear prepareWorkspace en el provider claude-print ([#242](https://github.com/julianjab/ia-flow/issues/242)) ([cc32fce](https://github.com/julianjab/ia-flow/commit/cc32fce5fd366ea1001bda3294fb357fd2100a7b))

## [1.11.1](https://github.com/julianjab/ia-flow/compare/v1.11.0...v1.11.1) (2026-09-14)


### Bug Fixes

* **desktop:** evitar colisión de nombre de volumen entre DMGs arm64/x64 ([f06f633](https://github.com/julianjab/ia-flow/commit/f06f633e65c8a3ce6a758f516ce33d2a591f63f6))

## [1.11.0](https://github.com/julianjab/ia-flow/compare/v1.10.0...v1.11.0) (2026-09-14)


### Features

* **agent-host:** exponer los runs en curso vía GET /v1/runs ([47e1b2a](https://github.com/julianjab/ia-flow/commit/47e1b2abaa1832c9f2100359c9c138e6e0200f22))
* **agent-host:** soportar wildcard de subdominio en CORS_ORIGINS ([a5c1ece](https://github.com/julianjab/ia-flow/commit/a5c1ece47f0a997f65f250d603c3d586edcc0357))
* **agents:** learnings en select_exit + recordatorio de memoria en el system prompt ([2b395ab](https://github.com/julianjab/ia-flow/commit/2b395ab8605e5c0c4f0c7d2670aca0bae1e4b72f))
* **server:** persistir AgentDefinition.output en SqliteAgentRepository ([#229](https://github.com/julianjab/ia-flow/issues/229)) ([7d5c38d](https://github.com/julianjab/ia-flow/commit/7d5c38d871f6a0003fe6b30362674a6bb793814a))
* **server:** resolver ${SECRETO} en args/env de la acción script ([cd68639](https://github.com/julianjab/ia-flow/commit/cd686399f8c58cbd95da9325ab63fc35c7c0cc85))


### Bug Fixes

* **agent-host:** rotar logs por tamaño y unificar formato con el server ([d74e840](https://github.com/julianjab/ia-flow/commit/d74e840bef9df4a410a362e5f7beed730d12e557))
* **agents:** learnings con key estable por tarea, no timestamp que crece sin límite ([af2d4c3](https://github.com/julianjab/ia-flow/commit/af2d4c327866f93c7855852cf8a64df25429cc5a))
* **server:** resolver \${SECRETO} de la acción script ANTES de {{event}} ([1b11060](https://github.com/julianjab/ia-flow/commit/1b11060faa96b36cc8412f9f1ae3b912d8b61d9c))
* **tools:** generalizar el pareo de server-tool colgado en pause_turn ([#237](https://github.com/julianjab/ia-flow/issues/237)) ([4f27b0a](https://github.com/julianjab/ia-flow/commit/4f27b0a04b4d98ae4038ea6be41c640211fc638e))
* **web:** 3 problemas más del adapter fetchAgentHostLogs ([d2ca8f8](https://github.com/julianjab/ia-flow/commit/d2ca8f82ae0068e643dbbe0958840fcb161b6185))
* **web:** corregir 4 problemas de la generalización de LogStreamSection ([3b2918f](https://github.com/julianjab/ia-flow/commit/3b2918fce8920192ca6b953484e4d4312dd3293b))

## [1.10.0](https://github.com/julianjab/ia-flow/compare/v1.9.0...v1.10.0) (2026-09-11)


### Features

* **skills:** agregar diagnose-agent-pause para tasks del engine pausadas en loop ([a9a9517](https://github.com/julianjab/ia-flow/commit/a9a9517964bfb10c4c1620781d859aee3e001e94))

## [1.9.0](https://github.com/julianjab/ia-flow/compare/v1.8.0...v1.9.0) (2026-09-11)


### Features

* **web:** tab de system prompt en la consola del agent-host ([737a0e7](https://github.com/julianjab/ia-flow/commit/737a0e704b72b7a659ccedb0724da2fd69111b53))

## [1.8.0](https://github.com/julianjab/ia-flow/compare/v1.7.0...v1.8.0) (2026-09-11)


### Features

* redespachar checkpoints sync huérfanos sin duplicar runs async ([#233](https://github.com/julianjab/ia-flow/issues/233)) ([0016cd6](https://github.com/julianjab/ia-flow/commit/0016cd6b7abca87e0f6060b6266fe377e33bb8d0))
* **remote:** run desacoplado, tools por disco, y la pausa del conector MCP que mataba el run ([#234](https://github.com/julianjab/ia-flow/issues/234)) ([7e5985a](https://github.com/julianjab/ia-flow/commit/7e5985a271b95e1018e2d76443692eb8223ef10a))


### Bug Fixes

* **issue-sources:** propagar el estado open/closed del issue a meta.state ([ffea3bc](https://github.com/julianjab/ia-flow/commit/ffea3bcaa5301405f5957dbe26b92a9f18fcb82b))

## [1.7.0](https://github.com/julianjab/ia-flow/compare/v1.6.0...v1.7.0) (2026-09-10)


### Features

* agrega pr_merged/review_rounds a execution_logs ([#200](https://github.com/julianjab/ia-flow/issues/200)) ([3fd80e4](https://github.com/julianjab/ia-flow/commit/3fd80e4eed1447d46dd5945a18d375a57862a154))
* agregar tools de lectura de issues para el asistente de chat ([#219](https://github.com/julianjab/ia-flow/issues/219)) ([ae31ca6](https://github.com/julianjab/ia-flow/commit/ae31ca6beefe5d0beb49e63dee44b10a7cafb0b9))
* cablear TaskChatUseCase a las tools de lectura de issues ([#224](https://github.com/julianjab/ia-flow/issues/224)) ([05014b9](https://github.com/julianjab/ia-flow/commit/05014b9cc5e26472e479ed78553ac1fca0e76708))
* complete_task acepta los campos de output inline ([#199](https://github.com/julianjab/ia-flow/issues/199)) ([452be82](https://github.com/julianjab/ia-flow/commit/452be82a7eab638ce03057da8129034fd1119ccf))
* **recoverable-runs:** mostrar checkpoints resumibles junto a los aborts ([4d66a6f](https://github.com/julianjab/ia-flow/commit/4d66a6ffda152196e521d4ebc2a19e586140a2d7))
* **server:** config editable de system prompts por caller ad-hoc de AssistWithAiUseCase ([#226](https://github.com/julianjab/ia-flow/issues/226)) ([2e5f6ae](https://github.com/julianjab/ia-flow/commit/2e5f6ae95ffb74d9b479a1c383de9853b799e86f))
* **server:** filtrar checkpoints recuperables por task cerrada + delete endpoint ([fe84c8c](https://github.com/julianjab/ia-flow/commit/fe84c8ceee72b95fc14b98ed747bd4c6363198dc))
* **tasks:** abrir la tarea seleccionada vía path param, no query ([f24f20b](https://github.com/julianjab/ia-flow/commit/f24f20b1546486f2208666287d3b11d60d50341d))
* **tasks:** agrupar TE ESPERA por tema con Haiku (GetTaskGroupsUseCase) ([79c8f11](https://github.com/julianjab/ia-flow/commit/79c8f117b939b69c7519aa0a9d8798d309b92ce3))
* **tasks:** unificar orden de lista en disposición/repo/fuente ([5ae33bf](https://github.com/julianjab/ia-flow/commit/5ae33bffda42a933aa193978625be564e11de2c0))
* **web:** agregar link desde detalle de ejecución a la tarea en Tareas ([1ef5d8f](https://github.com/julianjab/ia-flow/commit/1ef5d8f761be4b4643460f549e6ad76cbe4307e9))
* **web:** asistente de tareas — panel de chat en Tareas ([#220](https://github.com/julianjab/ia-flow/issues/220)) ([cdb993a](https://github.com/julianjab/ia-flow/commit/cdb993ab305217f17877321248549f3e3f230faf))
* **web:** barra de pasos del pipeline en el detalle de tarea ([f64b57c](https://github.com/julianjab/ia-flow/commit/f64b57c16a3a00a97cea539a7754dbdab928c80b))
* **web:** botón para eliminar un checkpoint recuperable ([656c011](https://github.com/julianjab/ia-flow/commit/656c011fb275d7bab9f885490950d368ad67d3c3))
* **web:** columna de detalle redimensionable en Tareas (--bp-split) ([3548b46](https://github.com/julianjab/ia-flow/commit/3548b46c3c2cfcca0d68650f4e95900d3b5a2434))
* **web:** columnas redimensionables arrastrando en Ejecuciones ([7818438](https://github.com/julianjab/ia-flow/commit/78184381692b47e7dfa5195220ce8ad632b97fcd))
* **web:** columnas redimensionables arrastrando en la lista de Tareas ([5dc4e6f](https://github.com/julianjab/ia-flow/commit/5dc4e6fdf11d2fef4dda6754d765472217becfa0))
* **web:** composable de columnas de tabla redimensionables ([c24396b](https://github.com/julianjab/ia-flow/commit/c24396b8e832d4e7b7471a1cd8db61694d29edb4))
* **web:** distinguir tareas ya cerradas en el board del resto sin ejecutar ([12ecebd](https://github.com/julianjab/ia-flow/commit/12ecebdb9d397feef23acac3c75a6d892c38ac57))
* **web:** eje texto: en taskFilters, contains sin acentos ([2f9b1bb](https://github.com/julianjab/ia-flow/commit/2f9b1bba523c2697335c4ac064d60f2c332c5edd))
* **web:** el chip de disposición en Tareas es un filtro real, no uno paralelo ([08f686c](https://github.com/julianjab/ia-flow/commit/08f686cf54280578f3672226db32cc073335d1d1))
* **web:** filtrar tareas por texto del título (contains, sin acentos) ([a463237](https://github.com/julianjab/ia-flow/commit/a4632371c44b0f0abece0308ffa8592973b1f937))
* **web:** grupos de tareas por tema colapsables ([7f130fd](https://github.com/julianjab/ia-flow/commit/7f130fd860877f3fb567b57eea1bf07e4283cd91))
* **web:** linkear cada run del detalle de tarea a su ejecución ([24d00d7](https://github.com/julianjab/ia-flow/commit/24d00d7315b1203e6bcd25194e1fbced03b2f4f9))
* **web:** permitir colapsar el panel EN VUELO ([1c4683f](https://github.com/julianjab/ia-flow/commit/1c4683f3d247a2fcd67769b02cab44429f068c05))
* **web:** quick filters como chips genéricos de ListControlsBar ([e07f6e5](https://github.com/julianjab/ia-flow/commit/e07f6e57c9d931fb51ed7cd1e1f169f751d60aee))
* **web:** reusar TaskExecutions en Runs recuperables (tarea + historial) ([0ec3891](https://github.com/julianjab/ia-flow/commit/0ec38919a77a58d8acf21a7275091e615b46f679))
* **web:** scroll horizontal en Ejecuciones cuando las columnas exceden el ancho ([c2abba3](https://github.com/julianjab/ia-flow/commit/c2abba314a3e52245935175515d277283c6790c2))
* **web:** scroll horizontal en Tareas cuando las columnas exceden el ancho ([cdc2ee4](https://github.com/julianjab/ia-flow/commit/cdc2ee4a241a84af2180807c5113aca497f5871c))
* **web:** split lista|detalle redimensionable en Ejecuciones ([6d41b01](https://github.com/julianjab/ia-flow/commit/6d41b011ebf1a412674716c5814a3939607681d8))
* **web:** toggle "agrupar por tema" en el bucket TE ESPERA ([6c2dae2](https://github.com/julianjab/ia-flow/commit/6c2dae22f44f740e5ffa4bf4cc9a5df09561191b))
* **web:** useResizableColumns soporta maxWidth e invert ([54f8baa](https://github.com/julianjab/ia-flow/commit/54f8baa8acfcb376ddb072f9a826ae44a06e8bfb))


### Bug Fixes

* **ai-providers:** sanear mcp_tool_use huérfano antes de reenviar el historial ([0d0bc89](https://github.com/julianjab/ia-flow/commit/0d0bc89ec27dd923660a499ef048b4caf3b430be))
* run.finished emite el outcome real del agente, no el del dispatch ([#202](https://github.com/julianjab/ia-flow/issues/202)) ([708b2ab](https://github.com/julianjab/ia-flow/commit/708b2ab9b700b8df8031bbc7f66312b7d8c8c016))
* **server:** borrar las waits de una task al eliminarla ([d3de595](https://github.com/julianjab/ia-flow/commit/d3de5952436df021beb04643073ea65483664549))
* **server:** excluir de checkpoints recuperables los runs en curso ([9e6fb09](https://github.com/julianjab/ia-flow/commit/9e6fb09a3b02952232f3feef5ea67e239e613fc5))
* **server:** propagar status HTTP real del upstream en /api/tasks/assistant/chat ([#227](https://github.com/julianjab/ia-flow/issues/227)) ([7b4b000](https://github.com/julianjab/ia-flow/commit/7b4b0005277d2d6c408c4b5a28fdcfb21d59fead))
* **server:** sacar seed de proyecto default y tolerar cero proyectos ([#228](https://github.com/julianjab/ia-flow/issues/228)) ([15d62b8](https://github.com/julianjab/ia-flow/commit/15d62b83fcaad454fbf80c63d693e073a1575663))
* **tasks:** cerrar el detalle si :detailId apunta a una tarea no cargada ([fa04329](https://github.com/julianjab/ia-flow/commit/fa0432952e203bcc5064c5cecaf7eb2650509a6a))
* **web:** "Abortar"/"Detener" sólo en el detalle de la ejecución, no en la fila ([88b5221](https://github.com/julianjab/ia-flow/commit/88b522199ef66eb33f0ac745bb8d5a2d2b48827d))
* **web:** "Resolver" en Ejecuciones sólo si el run cancelado sigue recuperable ([0fec044](https://github.com/julianjab/ia-flow/commit/0fec044219667dfc91eaa3cd27f7e3f5c74fd7f1))
* **web:** agrega :key explícito para evitar crash de Vue 3 al patchear componentes de tipo distinto ([#203](https://github.com/julianjab/ia-flow/issues/203)) ([1a2475d](https://github.com/julianjab/ia-flow/commit/1a2475daa979232f55c8b0344b57e347e6e89b82))
* **web:** apagar el a:hover global en links que se pintaban de teal entero ([6f4995c](https://github.com/julianjab/ia-flow/commit/6f4995c708d4e65c58fa5bf529eda910e7aef176))
* **web:** aplicar disposicion en filterTasks — no sólo en el modo disposición ([5f11fcf](https://github.com/julianjab/ia-flow/commit/5f11fcfcbc5676f3d6553b20abd9a12df7321f56))
* **web:** clip en .exec-list-wrapper — evita que la tabla se desborde ([4d9bdaa](https://github.com/julianjab/ia-flow/commit/4d9bdaadcfd37c8853a5282bb7676752da6aa3f1))
* **web:** colapsar reintentos de la misma tarea en TE ESPERA ([c275d89](https://github.com/julianjab/ia-flow/commit/c275d8939ba777411ce7cd5929d6d111c077fc1c))
* **web:** comprimir el header de Ejecuciones (HealthVerdict) ([5e7cb70](https://github.com/julianjab/ia-flow/commit/5e7cb70ebf5aa6bc5a3ae437e9708ad361db2614))
* **web:** considerar el repo del PR vinculado en el filtro `repo:` de tareas ([95eb684](https://github.com/julianjab/ia-flow/commit/95eb68445ff1e277d4f504445c716b4b31a3e39b))
* **web:** Ejecuciones — un solo scroll para la lista y uno para el detalle ([0788e0c](https://github.com/julianjab/ia-flow/commit/0788e0ce7815cd9d8ff44f0a01fef75d7b5ab400))
* **web:** el chip de ejecuciones activas abre el run, no solo la lista ([c0f061a](https://github.com/julianjab/ia-flow/commit/c0f061afb3d2c805b6e8b995078489c14b178e2c))
* **web:** el detalle de Tareas tapaba toda la pantalla ([d115335](https://github.com/julianjab/ia-flow/commit/d115335e6ac0ba0e1808fde50302210bfa820c6f))
* **web:** el handle de "tarea · razón" agranda esa columna, no agente ([1a0cb5d](https://github.com/julianjab/ia-flow/commit/1a0cb5de440c17b48ef98bd1f5b20c115ff14eb9))
* **web:** el handle de "tarea" agranda tarea, no issue ([12230c0](https://github.com/julianjab/ia-flow/commit/12230c0405c6f83a7e6dcb33106827ccc9c634df))
* **web:** el overlay de detalle de tarea usa 60% de ancho, no 400px fijo ([51e7eb4](https://github.com/julianjab/ia-flow/commit/51e7eb4dea7af4752703cda2abf5dcb3d366d113))
* **web:** el stepper no marca "hecho" un status que nunca corrió ([2cce7d8](https://github.com/julianjab/ia-flow/commit/2cce7d821a4d26769b22e11e84304028ac4b097f))
* **web:** Enter en texto plano aplica el filtro texto: en Tareas ([03fd541](https://github.com/julianjab/ia-flow/commit/03fd541d4078cd3e011067f72724448e88f4f6e4))
* **web:** fijar el alto del panel de tarea en split para que el pie no se pierda ([6f41f90](https://github.com/julianjab/ia-flow/commit/6f41f902f1e2143b26b216b38ef5342803b939c9))
* **web:** la lista de ejecuciones arranca colapsada siempre ([340c19a](https://github.com/julianjab/ia-flow/commit/340c19a6e005b14e799f2475b5442c800398ee9f))
* **web:** min-width en .runs-list y contraste del motivo en TaskExecutions ([81c0008](https://github.com/julianjab/ia-flow/commit/81c00080a1e384536ca09fcb70e96b18e4f67b17))
* **web:** no inferir el status terminal desde tareas sin posición conocida ([c506fb1](https://github.com/julianjab/ia-flow/commit/c506fb1c44fbf3ab7539a831791088afc8501f98))
* **web:** ocultar el texto de estado en la columna del glifo de TaskRow ([da56dc1](https://github.com/julianjab/ia-flow/commit/da56dc133410cdcf81f31411e68c318db9a4cb9f))
* **web:** resolver closedTaskIds tambien en la pestaña global de Ejecuciones ([ea282b0](https://github.com/julianjab/ia-flow/commit/ea282b0bf1ea6c5c6684d3fda238496a361cbdf1))
* **web:** sacar RunningRunsPanel de Ejecuciones — duplicaba "avanza solo" ([ed14648](https://github.com/julianjab/ia-flow/commit/ed14648961a0b8a59e0e558026e76e42bcbe4218))
* **web:** sincronizar activeProjectId antes de montar los hijos del proyecto ([3d1e5df](https://github.com/julianjab/ia-flow/commit/3d1e5df78382bfd1f7bb2e0c640b79294801ee05))
* **web:** status terminal robusto ante cache desactualizado y comparación case-insensitive ([a14a703](https://github.com/julianjab/ia-flow/commit/a14a703296de3951ae7a7736ba2ee8223762ccd7))
* **web:** Tareas colapsa a mobile por ancho de LISTA, no de ventana ([0378f99](https://github.com/julianjab/ia-flow/commit/0378f9997f7d6490efb9e2349c264e41013f8a7f))
* **web:** toda columna con etiqueta es arrastrable, sin absorbedora oculta ([65dfdd2](https://github.com/julianjab/ia-flow/commit/65dfdd2e5a1badaf72c11aea6e2a11b76496e418))
* **web:** toda fila de Ejecuciones linkea a su tarea aunque falle la URL del issue ([9828d80](https://github.com/julianjab/ia-flow/commit/9828d8069f368815c5080423f5a9cc334b745227))
* **web:** usar todo el ancho disponible en app-shell__main ([c6874f4](https://github.com/julianjab/ia-flow/commit/c6874f42a903a5b8dc41f05bdcac163f16958d08))


### Performance Improvements

* **tools:** espaciar el guardado de checkpoint del loop agéntico ([#212](https://github.com/julianjab/ia-flow/issues/212)) ([2849f85](https://github.com/julianjab/ia-flow/commit/2849f8501516ba7087aa26e798c7989ad51a33b6))


### Reverts

* **web:** sacar overflow:auto de .task-table / .exec-list-wrapper ([e4bdac7](https://github.com/julianjab/ia-flow/commit/e4bdac7f810b6257255d4467c6014ca83f09aca4))

## [1.6.0](https://github.com/julianjab/ia-flow/compare/v1.5.0...v1.6.0) (2026-09-08)


### Features

* **web:** permitir colapsar el bucket EN VUELO en ejecuciones ([69559ce](https://github.com/julianjab/ia-flow/commit/69559ce04214b7823eace040cd939b6ae6d3857b))
* **web:** rediseño mobile — blanco táctil, orden por disposición y chrome de dos filas ([#165](https://github.com/julianjab/ia-flow/issues/165)) ([1665f56](https://github.com/julianjab/ia-flow/commit/1665f56b0ec07eaf18e1713b8cc42dc661492c49))


### Bug Fixes

* sacar responseLanguage — config muerta que ningún provider lee ([#189](https://github.com/julianjab/ia-flow/issues/189)) ([2ab16d2](https://github.com/julianjab/ia-flow/commit/2ab16d233f53765c9954ea91ccaedc479c428cef))

## [1.5.0](https://github.com/julianjab/ia-flow/compare/v1.4.1...v1.5.0) (2026-09-08)


### Features

* **agent-engine:** verify gate — el engine valida el código antes de cerrar un run ([#173](https://github.com/julianjab/ia-flow/issues/173)) ([2ad5c0a](https://github.com/julianjab/ia-flow/commit/2ad5c0a059e21bbc5cde070ea65472b02d225b79))


### Bug Fixes

* **agent-engine:** el brief de wait.resumed llega al reanudar un checkpoint ([#172](https://github.com/julianjab/ia-flow/issues/172)) ([3a0efdd](https://github.com/julianjab/ia-flow/commit/3a0efddfbd4d1aff5fdd3d980760809834c3254e))

## [1.4.1](https://github.com/julianjab/ia-flow/compare/v1.4.0...v1.4.1) (2026-09-08)


### Bug Fixes

* **tools:** don't end the run on an mcp_tool_use deferred by a parallel client tool ([#170](https://github.com/julianjab/ia-flow/issues/170)) ([344f841](https://github.com/julianjab/ia-flow/commit/344f841def7660d17a676f2218041d4821866b05))

## [1.4.0](https://github.com/julianjab/ia-flow/compare/v1.3.0...v1.4.0) (2026-09-07)


### Features

* **web:** detalle de tarea — pantalla completa, estado y acciones por estado ([#159](https://github.com/julianjab/ia-flow/issues/159)) ([9b11197](https://github.com/julianjab/ia-flow/commit/9b1119776856fbe3ef4de77172466cc438dd724b))
* **web:** el board pasa a ser un board — una columna por vez ([#163](https://github.com/julianjab/ia-flow/issues/163)) ([de11afe](https://github.com/julianjab/ia-flow/commit/de11afee2427c04c1f1ea6f19b896e7aafb8a48d))
* **web:** En vuelo — los runs corriendo, arriba del historial ([#162](https://github.com/julianjab/ia-flow/issues/162)) ([8bc68fe](https://github.com/julianjab/ia-flow/commit/8bc68fe762d26745397dfff046f366108edcc04f))
* **web:** patrón de fallo del día en el dashboard ([#164](https://github.com/julianjab/ia-flow/issues/164)) ([1c522af](https://github.com/julianjab/ia-flow/commit/1c522af1b49e66eff2319eb7fb9a170e09b770bf))
* **web:** Qué sigue — cola priorizada con la razón de cada puesto ([#161](https://github.com/julianjab/ia-flow/issues/161)) ([a8904d6](https://github.com/julianjab/ia-flow/commit/a8904d6f0da4a2d9c4d18f2b20cb8858211a0442))
* **web:** RunPreviewCard — por qué la tarea está siendo ignorada ([#167](https://github.com/julianjab/ia-flow/issues/167)) ([f527eff](https://github.com/julianjab/ia-flow/commit/f527efff6cf96125818e20d829d1b388af776a58))


### Bug Fixes

* **agent-engine:** preservar el checkpoint de un run truncated ([#169](https://github.com/julianjab/ia-flow/issues/169)) ([d941eac](https://github.com/julianjab/ia-flow/commit/d941eac1f8864b7db84d6546e68e6548fc2530a4))

## [1.3.0](https://github.com/julianjab/ia-flow/compare/v1.2.0...v1.3.0) (2026-09-07)


### Features

* **agent-engine,server:** persiste structuredOutput en execution_logs y lo rinde como {{task.previous_outputs}} ([#149](https://github.com/julianjab/ia-flow/issues/149)) ([6f345c6](https://github.com/julianjab/ia-flow/commit/6f345c6ba915ae331ea08e5671c9c18ef79b58ac))
* **engine:** propaga traceId a issue.created/issue.status_changed en polling ([f78907c](https://github.com/julianjab/ia-flow/commit/f78907c4e76a99fcfc4790a1fce1cf5c693ca8c6))
* expone variables de PR (número, diff, archivos, CI) en el prompt ([#151](https://github.com/julianjab/ia-flow/issues/151)) ([27badfc](https://github.com/julianjab/ia-flow/commit/27badfc7d0680ea52461ba721665affabc3b05e7))
* **server:** blockers en batch para un listado de tareas ([5a8045f](https://github.com/julianjab/ia-flow/commit/5a8045f9697061193d9d68f2f58ba82fb8f1fa4f))
* **server:** GET /api/tasks/:id/run-preview — por qué NO levanta un run ([8cc6734](https://github.com/julianjab/ia-flow/commit/8cc67345c022591a2b5aaab0b306bb32d777f5c2))
* **server:** POST /api/tasks/:id/run — correr una tarea sin mover el board ([e1f0615](https://github.com/julianjab/ia-flow/commit/e1f06157cf4cf2b1ac28749f713461315f5ca9bd))
* **server:** último run + intentos por tarea en una sola request ([0fcab2b](https://github.com/julianjab/ia-flow/commit/0fcab2b861fd11141b88a840a83fd37613738f8f))
* **tools:** fs_list recursivo, fs_grep paginado/contexto y fs_glob ([#152](https://github.com/julianjab/ia-flow/issues/152)) ([c25094c](https://github.com/julianjab/ia-flow/commit/c25094c6330ddee4af3b8f16e179c97cbaf6a49c))
* **web:** agrega buscador y resaltado de actividad viva al panel de Pipeline ([2932e05](https://github.com/julianjab/ia-flow/commit/2932e059d096f97e3e2d3297d8eed434162ce4a4))
* **web:** agrupa el Pipeline por evento y cambia el buscador a campo:valor ([058e80b](https://github.com/julianjab/ia-flow/commit/058e80bf52607be04a7b65a8c881733f9811db1d))
* **web:** botón "Correr" en cada tarjeta de tarea ([63e68f8](https://github.com/julianjab/ia-flow/commit/63e68f85f3d872b8b0836c7536576c011ee5ef78))
* **web:** el detalle explica por qué la tarea correría — o por qué no ([fafe0b9](https://github.com/julianjab/ia-flow/commit/fafe0b9f055fffda60deaeb33891605960dcaca6))
* **web:** estado de ejecución en la fila de tarea (sección 1 del handoff) ([fed74af](https://github.com/julianjab/ia-flow/commit/fed74af8749edfee466de7c4422badfaa08a3dcc))
* **webhooks:** traceId end-to-end desde el delivery hasta execution_logs ([468402b](https://github.com/julianjab/ia-flow/commit/468402b9fa37eab168759389c877c58d907560fa))
* **web:** mover "Correr" al detalle de la tarea y darle contexto ([6709367](https://github.com/julianjab/ia-flow/commit/67093678973ec8915fe86d75388317622036d182))
* **web:** muestra traceId como fila del drawer de ejecuciones ([dcf207e](https://github.com/julianjab/ia-flow/commit/dcf207e72c9fc890ae3b564226f2fc49c746ecca))
* **web:** sección de ejecuciones en el detalle de la tarea ([790c820](https://github.com/julianjab/ia-flow/commit/790c82061e864739e0477c76529adc78d4d521ce))
* **web:** traceId filtrable en Ejecuciones + link desde el drawer ([d4b3ec1](https://github.com/julianjab/ia-flow/commit/d4b3ec1b466994b2a95971e3a7051684690d340f))


### Bug Fixes

* **agent-engine:** retoma runs sync huérfanos en la misma fila en vez de abrir una nueva ([2b7a42c](https://github.com/julianjab/ia-flow/commit/2b7a42c0a30654d199e3743da85d8a7eb517c3c2))
* **ai-providers:** autenticar contra el daemon el MCP sintético y el hook de terminal ([59ed985](https://github.com/julianjab/ia-flow/commit/59ed985ee5e9f63ac13ddfb5b7286501081a38b2))
* **ai-providers:** reintenta 429/5xx/529 contra la Anthropic API ([#150](https://github.com/julianjab/ia-flow/issues/150)) ([75d3529](https://github.com/julianjab/ia-flow/commit/75d3529859943ff5c56e71f2f6a1b0238af78e0c)), closes [#134](https://github.com/julianjab/ia-flow/issues/134)
* **ci:** apaga Spotlight antes de empaquetar el .dmg ([5f8cae1](https://github.com/julianjab/ia-flow/commit/5f8cae153616e93d943b45bbf5566dd401d70896))
* effort sin default y desalineado del modelo default ([#156](https://github.com/julianjab/ia-flow/issues/156)) ([e2b4820](https://github.com/julianjab/ia-flow/commit/e2b4820510e20f98e2b942516cd4e10e3d384198))
* **issue-sources:** no cancelar un run cuando el source reporta status vacío ([a186aa1](https://github.com/julianjab/ia-flow/commit/a186aa11925073f70f45745ef320f0b482f04bad))
* **scripts:** usar terminal-notifier con fallback a osascript ([9cc0bfd](https://github.com/julianjab/ia-flow/commit/9cc0bfd1e46b0ccd09fb5d0fdcd020ed37fcb028))
* **server:** acotar listLatestByTask y resolver los ids fuera del snapshot ([3907b27](https://github.com/julianjab/ia-flow/commit/3907b2716388104002a2631678322f1c259e4eb3))
* **server:** declarar @ia-flow/rules como dependencia explícita ([#157](https://github.com/julianjab/ia-flow/issues/157)) ([67a13da](https://github.com/julianjab/ia-flow/commit/67a13daa8343b4736ad5b0db256dccb2af28aef4)), closes [#144](https://github.com/julianjab/ia-flow/issues/144)
* **server:** mandar daemonToken sólo a los remotos async ([60801fc](https://github.com/julianjab/ia-flow/commit/60801fcac4703c0dafaf3d9abe2ea2de3673bbcd))
* **server:** responder GET/DELETE en /api/mcp y no 404 los métodos desconocidos ([590c8a0](https://github.com/julianjab/ia-flow/commit/590c8a012d97f3841271c796157274989d8ea677))
* **tools:** fs_read numera líneas y fs_edit/fs_write exigen lectura previa ([#158](https://github.com/julianjab/ia-flow/issues/158)) ([ee83d6c](https://github.com/julianjab/ia-flow/commit/ee83d6cc2584d0f27516c3b77e95dae3ba3dc119))
* **tools:** no reenviar ni checkpointear un mcp_tool_use sin resolver ([bb6b36a](https://github.com/julianjab/ia-flow/commit/bb6b36ad849f2794fb31f09cf8d42cc3d4cb7e66))
* **tools:** tokenizar parseArgv respetando comillas y escapes ([#155](https://github.com/julianjab/ia-flow/issues/155)) ([c65e63f](https://github.com/julianjab/ia-flow/commit/c65e63f85102c22ef1d857478023ea4bda7f308d)), closes [#136](https://github.com/julianjab/ia-flow/issues/136)
* **web:** capitalizar Status en el fallback de campos sin catálogo ([f5ccc01](https://github.com/julianjab/ia-flow/commit/f5ccc01da27575cec23bc78e9e9229fa9ce17879))
* **web:** cuatro agujeros del estado de ejecución en el listado ([284e56e](https://github.com/julianjab/ia-flow/commit/284e56e5a11c9aed2203a3c0ce0f2dca30306f20))
* **web:** ExecutionsSection sigue la semántica actual de firingOutcome ([#154](https://github.com/julianjab/ia-flow/issues/154)) ([d9811f7](https://github.com/julianjab/ia-flow/commit/d9811f7b1792b01eedafe7e279ba4e862ccb6f46)), closes [#153](https://github.com/julianjab/ia-flow/issues/153)
* **web:** la duración de un run no muestra "1m 60s" ([3c6310b](https://github.com/julianjab/ia-flow/commit/3c6310be0521324f26066f9eb4cf12042ff621a4))
* **web:** la tabla de tareas de desktop se superponía ([27d2496](https://github.com/julianjab/ia-flow/commit/27d2496094068bc28a26825291906768da1ccc30))
* **web:** meter los chips de labels dentro del ComboBox, no al lado ([6d3ce89](https://github.com/julianjab/ia-flow/commit/6d3ce897bade69f0e1981b0e8c35944a6017d761))
* **web:** mostrar el resultado de la última acción del pipeline ([aab336a](https://github.com/julianjab/ia-flow/commit/aab336a63a78835fc98dc142c61c3b0a4b1e58c8))
* **web:** no colapsar el sidebar mobile al navegar a un nodo con hijos ([509991c](https://github.com/julianjab/ia-flow/commit/509991cc0c0e1724527403fdb99d292ef75093c3))
* **web:** no pintar el veredicto de un run sobre otra tarea ([8687ac9](https://github.com/julianjab/ia-flow/commit/8687ac93a1847263e7dc051727c68ece92e510a8))
* **web:** no truncar valores largos en el árbol JSON del drawer ([f79f6fb](https://github.com/julianjab/ia-flow/commit/f79f6fb55e69b87cf9c39002b925788633c73638))
* **web:** usar ComboBox con valor libre en campo/valor de outcomes ([011b2b6](https://github.com/julianjab/ia-flow/commit/011b2b6a59427f53236e69e0f3609ffcdf5ff21b))

## [1.2.0](https://github.com/julianjab/ia-flow/compare/v1.1.0...v1.2.0) (2026-09-04)


### Features

* **agent-engine,server:** encola el brief en vez de perderlo cuando el dispatch choca con el lock de la task ([6e2c162](https://github.com/julianjab/ia-flow/commit/6e2c16240694184f701f4eb1051a5d8125e1e57d))
* **agent-engine:** registrar y resolver upstream-aborts en Agent.run ([c72b92e](https://github.com/julianjab/ia-flow/commit/c72b92e5e169ff03ece777531bf4ec5be440e1a6))
* cablea baseWhen de proyecto al motor de reglas ([691fcc4](https://github.com/julianjab/ia-flow/commit/691fcc4613460b9e103ec1fd055066ecde66f80c))
* **issue-sources,server:** resuelve item.status para issue_comment/issues ([0e487b3](https://github.com/julianjab/ia-flow/commit/0e487b35dfae40b4791f252c847d794c8d48af9e))
* **issue-sources:** agregar GithubHybridSource — issues + Project v2 board ([c46eb9c](https://github.com/julianjab/ia-flow/commit/c46eb9c952a11d256773cebbcabf09f414ad04e8))
* **issue-sources:** componer github-projects + issues por config, no por kind aparte ([c01bffc](https://github.com/julianjab/ia-flow/commit/c01bffc1195b0a2b011056ff04f785bf4b473de0))
* **issue-sources:** reactToComment y target 'none' en postToTarget ([5763c6e](https://github.com/julianjab/ia-flow/commit/5763c6e7071b245f6b340bf6551d4ef7602e8eee))
* **rules:** agrega liveInject a la acción agent para entregar el brief en vivo ([75d6124](https://github.com/julianjab/ia-flow/commit/75d6124b29b0aa83f36f375aa2d90d814e15c857))
* **rules:** permite ANDear condiciones base con el when de cada regla ([5ec974c](https://github.com/julianjab/ia-flow/commit/5ec974c04b054d237c4f4062db0dbf0bb97b1c78))
* **rules:** registrar por qué un when rechazó una regla ([#132](https://github.com/julianjab/ia-flow/issues/132)) ([5df1258](https://github.com/julianjab/ia-flow/commit/5df1258c2d9c46fbc882aa59ca6d26219e97e50a))
* **scripts:** agregar runner local para el roster de ai-development-flow ([da82089](https://github.com/julianjab/ia-flow/commit/da820892b8aba6b33bbbbf98aba6d2e4174b2336))
* **server-logs:** filtro extra:&lt;clave&gt;:&lt;regexp&gt; sobre extras del log ([f81ff6f](https://github.com/julianjab/ia-flow/commit/f81ff6f7f469bbbc3d158709b9b7d538aa111855))
* **server:** IAgentAbortRepository + implementación SQLite ([aa21f0b](https://github.com/julianjab/ia-flow/commit/aa21f0b64631c4336c4ae1690032608f678401f1))
* **server:** incluye el node id del comentario en issue_comment.created ([a89c196](https://github.com/julianjab/ia-flow/commit/a89c1965d17b2f2155fdeac763089d58054b6f37))
* **server:** migración 069 — tabla agent_aborts ([3a7314f](https://github.com/julianjab/ia-flow/commit/3a7314f3a8119bbc43eb7928ef4301fabaffb92d))
* **server:** permite precargar un runner.yaml en el flavor full ([245e5fc](https://github.com/julianjab/ia-flow/commit/245e5fc45a2cacee2398becb5f6e391b7b4eb7c2))
* **server:** retry automático de upstream-aborts + API para forzarlo ([f38d573](https://github.com/julianjab/ia-flow/commit/f38d5739c70f8d282426769130b5dcdf62ba5728))
* **server:** WebSocket opt-in de logs/ejecuciones en el flavor runner ([b6fdb5f](https://github.com/julianjab/ia-flow/commit/b6fdb5f0464586a6f7113538ebf5e628247e2b53))
* **shared,rules:** agrega when por-acción al do[] de una regla ([5569ec7](https://github.com/julianjab/ia-flow/commit/5569ec759f33106f2ec3920ed5bcbc8fc9572193))
* **tools:** nueva tool react_to_comment ([6c08526](https://github.com/julianjab/ia-flow/commit/6c08526f4a1c90bb135c401a21e5883e59bb2409))
* **web:** agregar token extra:&lt;clave&gt;:&lt;regexp&gt; al filtro de logs ([dd93f8d](https://github.com/julianjab/ia-flow/commit/dd93f8d8ce92bcfed0766022e129ca1849cdd568))
* **web:** columnas dinamicas de extras en la tabla de logs, estilo Datadog ([703c9d8](https://github.com/julianjab/ia-flow/commit/703c9d839c7aaf0e240879dce4e8bb049ddabeda))
* **web:** edita baseWhen del proyecto en el tab de Provider ([9d6b3bb](https://github.com/julianjab/ia-flow/commit/9d6b3bb555944b5bf1e95c6248134cf682741b40))
* **web:** editor de when por-acción en ActionsEditor — cierra el gap de paridad API↔front ([9e323bb](https://github.com/julianjab/ia-flow/commit/9e323bbc248b72d4b82b7c263b29d6fa4fe0460d))
* **web:** feedback visual en el drag & drop de columnas ([96d323e](https://github.com/julianjab/ia-flow/commit/96d323e56b0cc33b5bcbb03541a487eafffbdc10))
* **webhooks:** incluir el set completo de labels en el evento issues.* ([6039d19](https://github.com/julianjab/ia-flow/commit/6039d197450bad1bf7290cf2a26ee8ddccb08596))
* **web:** live mode y actualizar manual en Logs del servidor ([56584f6](https://github.com/julianjab/ia-flow/commit/56584f66f57f7a8a1110176f0f76ce27ad72fce2))
* **web:** opción 'Ninguno' en el selector de destino de comentario ([d582201](https://github.com/julianjab/ia-flow/commit/d58220129e2347f106f757733f7d9cbcdf880607))
* **web:** panel de runs abortados + reintento manual ([566f4ea](https://github.com/julianjab/ia-flow/commit/566f4ea74b9089ba03598ea93d98ba083c9e2e7b))
* **web:** permitir resizear columnas de server-logs, resaltado de drag sólo en el header ([1fc568f](https://github.com/julianjab/ia-flow/commit/1fc568f98a2bffa79b5ca7f02061e57d47ebd7d0))
* **web:** reconocer el kind github-hybrid en el picker de proyectos ([9f6fb4a](https://github.com/julianjab/ia-flow/commit/9f6fb4abb452cf9ace241b9dd89013409eefa2a1))


### Bug Fixes

* **agent-engine:** el cooldown post-cancelación sólo aplica a runs terminal ([6c720d6](https://github.com/julianjab/ia-flow/commit/6c720d62ad63d0962ced6cfcfe45c31d34729712))
* **agent-engine:** el fallback de lock devuelve skipped, no deferred, cuando ya entregó el brief ([a3b98be](https://github.com/julianjab/ia-flow/commit/a3b98bee81d335873a39031199657fdc9b7c4b5f))
* **agent-engine:** el fallback de lock sólo entrega si el run en vuelo es del mismo agente y drena en vivo ([c8e3792](https://github.com/julianjab/ia-flow/commit/c8e379271a3aa913c406eebdad6ff248af791c5d))
* **agent-engine:** finaliza execution_logs aunque el agente no declare exits ([376227d](https://github.com/julianjab/ia-flow/commit/376227db9126024724dd97abb342019d9fadcb3a))
* **agent-engine:** no registrar un abort sin projectId ([17defdd](https://github.com/julianjab/ia-flow/commit/17defdd7716aafe8577c82fba67fddc84a72d5d4))
* **issue-sources,web:** no degradar en silencio owner/repo a medias en github-projects ([c48a977](https://github.com/julianjab/ia-flow/commit/c48a977a3ca0d8419b2b9cbb5a5c479c1fab2b5f))
* **issue-sources:** identidad estable y matchesWebhook mas estricto en GithubHybridSource ([171b44e](https://github.com/julianjab/ia-flow/commit/171b44e2b7ddcc7444e91c8fed690504e163c654))
* **issue-sources:** LocalTaskSource.postComment respeta comment: none ([7c93b5e](https://github.com/julianjab/ia-flow/commit/7c93b5ecb32720a5d4a74169099a5fb5a6154f7f))
* **issue-sources:** matchesWebhook por discriminador + ids correctos en updateItem/isTracked ([ef0fb45](https://github.com/julianjab/ia-flow/commit/ef0fb450540ab294547a340389277638403f90e5))
* **issue-sources:** repoOwner real en isTrackedByIssuesConfig + slackThreadUrl del issue no se pierde ([61c99a5](https://github.com/julianjab/ia-flow/commit/61c99a5ea4e2c04080c9d245151d19541b2bf548))
* **issue-sources:** setSlackThreadUrl con el id del board + soporte real de title ([ac0b1eb](https://github.com/julianjab/ia-flow/commit/ac0b1eb5a80f32847b7d940a573247ba5e6f8a12))
* **issue-sources:** updateItem/deleteItem/getSlackThreadUrl en GithubHybridSource ([7b6e249](https://github.com/julianjab/ia-flow/commit/7b6e249547ca35217ab5bf1d082cfae5ecb5b930))
* **rules:** el when de una ref viajaba perdido — corría siempre, o con el when equivocado ([c9c888f](https://github.com/julianjab/ia-flow/commit/c9c888ffc15809c87d2e370b8ae9395d529f5efa))
* **server-logs:** acotar el costo del filtro extra:&lt;clave&gt;:&lt;regexp&gt; ([d4f5c25](https://github.com/julianjab/ia-flow/commit/d4f5c254c87363c74d2b7bd98ebfdcf6b93a0f80))
* **server-logs:** extra sin clave busca en cualquier campo + search case-insensitive ([4c0dd26](https://github.com/julianjab/ia-flow/commit/4c0dd2601c6f60b1bbfa7d17178c9612436de8fb))
* **server-logs:** no truncar msg al buscar + no 400 por un chip extra vacío ([b000dc8](https://github.com/julianjab/ia-flow/commit/b000dc815f1d48b40a1c628a23d1cbc1482f06b8))
* **server-logs:** reemplazar el glob-a-RegExp por un matcher iterativo ([54e5acf](https://github.com/julianjab/ia-flow/commit/54e5acf8055f8d4024676659a2757640e3e4dcda))
* **server-logs:** reemplazar la regexp arbitraria de extra por un glob seguro ([a32da6e](https://github.com/julianjab/ia-flow/commit/a32da6ec556006fbfc06c12a9658fb228847b3df))
* **server:** evita que executions.test.ts filtre su mock a @ia-flow/agent-engine ([6542027](https://github.com/julianjab/ia-flow/commit/6542027817bbc395c3a598fc59eb8f6c9fe2f25e))
* **server:** filas de agent_aborts huérfanas y barrido serializado ([2bb45c0](https://github.com/julianjab/ia-flow/commit/2bb45c0eb49b7110fc7ebdbad915de47b3f17ec1))
* **server:** no quemar attempts ni duplicar dispatch en el retry de aborts ([bbb54cc](https://github.com/julianjab/ia-flow/commit/bbb54cc094d2c269b5f1be27e6286326e284110c))
* **server:** resolveItemById estampa projectId, igual que el scan ([3d6602d](https://github.com/julianjab/ia-flow/commit/3d6602d0b59f7632f1ae6c3a2a25888aec009495))
* **server:** retry de aborts no bloquea HTTP y distingue deferred de skipped ([886b900](https://github.com/julianjab/ia-flow/commit/886b900947d25d0975af7fd1feeb22c307330eaf))
* **tools:** add_task_comment falla en vez de mentir con comment: none ([2dfe9f5](https://github.com/julianjab/ia-flow/commit/2dfe9f54c18532a59ae3f4386795032c38569fce))
* **tools:** fail_task no marca alreadyCommented con comment: 'none' ([cb41258](https://github.com/julianjab/ia-flow/commit/cb4125892faa8907feb7db7cdb00c0a24518c2b5))
* **tools:** las tools de cierre de task.ts ya no exigen task_id al modelo ([9a288ca](https://github.com/julianjab/ia-flow/commit/9a288ca87f6c807b77f2ef7a75855c7af8e92e6d))
* **tools:** propaga taskId a las sesiones async vía /api/mcp ([689d0c6](https://github.com/julianjab/ia-flow/commit/689d0c620f6bc50b8dab4c46f2d2e11f24b51e99))
* **tools:** react_to_comment valida el enum de reacción antes de la mutación ([073cf42](https://github.com/julianjab/ia-flow/commit/073cf42b833d4e35da075744efc6ee2a95974c68))
* **tools:** submit_output ya no exige que el modelo transcriba task_id ([c3e1858](https://github.com/julianjab/ia-flow/commit/c3e18584280f335561b04837f25400f63fc2abc0))
* **web:** angosta columnas fijas de la fila de ejecuciones para dar más ancho al título ([01d1a1c](https://github.com/julianjab/ia-flow/commit/01d1a1c71475a6d27547944b7b5f0d217b7a9834))
* **web:** doble clic en el resize de columna de Logs del servidor la restablece ([4a27d23](https://github.com/julianjab/ia-flow/commit/4a27d23039a61ba79908a7ba8975577d45be4a39))
* **web:** el header de server-logs sobresalía a la derecha de las filas ([e7d70c5](https://github.com/julianjab/ia-flow/commit/e7d70c5c1fd2d330f50960744c0ecbb469a382b3))
* **web:** ellipsis real en las celdas de logs -- min-width numerico en vez de max-content ([77c716d](https://github.com/julianjab/ia-flow/commit/77c716d104472a779aae738d3f54fc6bbfac70c4))
* **web:** las columnas extra de Logs del servidor crecen con 1fr como Mensaje ([4c6ca24](https://github.com/julianjab/ia-flow/commit/4c6ca246f5c8a884336e69610f283c5b26a469de))
* **web:** manda el token del server elegido en el handshake de /ws ([2131b0d](https://github.com/julianjab/ia-flow/commit/2131b0d3a811c8aa1f3b40c2678a3cfb49348135))
* **web:** pasar la tabla de logs a CSS Grid y agregar quitar-columna-base, drag&drop, y claves anidadas ([129b255](https://github.com/julianjab/ia-flow/commit/129b255f91888a3e22e58f6de33a8bd03f40e8b3))
* **web:** render el detalle de server-logs como árbol JSON recursivo real ([6577ee7](https://github.com/julianjab/ia-flow/commit/6577ee7c4b91908106188804c8e16e319f057f7d))
* **web:** saca el truncado JS de mensaje/extras en Logs del servidor ([0a6d3c1](https://github.com/julianjab/ia-flow/commit/0a6d3c1978a4032174513482191547ef71c5f9b3))
* **web:** sacar los chips inline (run/task/agent/evt) de la fila de logs ([5fd5173](https://github.com/julianjab/ia-flow/commit/5fd5173ff58da530d8393b8ad73d34d29b0ee6d4))
* **web:** storage key v2, drag&drop cross-browser, colision extras/base, buscador de columnas, Campos completo ([c7fe4ec](https://github.com/julianjab/ia-flow/commit/c7fe4ecdee250ddb0b3723c255719fe5e0717734))
* **web:** toggleColumn respeta el guard de minimo-1 columna + hasOwn en getNestedValue ([883279b](https://github.com/julianjab/ia-flow/commit/883279becaf3911a2441365abf6b49fd99327992))
* **web:** unificar Campos + JSON crudo en una sola vista, con el "..." a la izquierda ([47a3a95](https://github.com/julianjab/ia-flow/commit/47a3a95b6f53759b61faa697757e4856e8a49dfa))
* **web:** validar que el patrón de extra:&lt;clave&gt;:&lt;regexp&gt; compile ([2d92cdc](https://github.com/julianjab/ia-flow/commit/2d92cdc48daa20b5b348368ab0546e55ebaaed0e))
* **workspace:** corrige la resolución de Node vía fnm y un PATH inseguro ([1fd08d0](https://github.com/julianjab/ia-flow/commit/1fd08d0a959bad047de815acc805d9c889a5d9ec))
* **workspace:** drena stderr de fnm para evitar un hang en binDirFor ([f1c03fa](https://github.com/julianjab/ia-flow/commit/f1c03fae5d35842cb0174a7400a5c90a63962c33))
* **workspace:** el commit de autosalvage no corre hooks del repo target ([a8f799e](https://github.com/julianjab/ia-flow/commit/a8f799ed4bcff08f898822db727fe04322b9f3a6))
* **workspace:** resuelve el Node del repo target antes de correr git hooks ([db08583](https://github.com/julianjab/ia-flow/commit/db08583b1ed215fdb2b358b6befbc63a5192a4da))

## [1.1.0](https://github.com/julianjab/ia-flow/compare/v1.0.0...v1.1.0) (2026-09-02)


### Features

* **rules:** whenText puede evaluar la conversación reciente del issue ([#129](https://github.com/julianjab/ia-flow/issues/129)) ([8914bd8](https://github.com/julianjab/ia-flow/commit/8914bd8133d155bf837921950b1d10b5cd9a38d9))

## [1.0.0](https://github.com/julianjab/ia-flow/compare/v0.3.0...v1.0.0) (2026-09-02)


### ⚠ BREAKING CHANGES

* el pipeline se configura con reglas sobre eventos, y un run puede detenerse y volver ([#122](https://github.com/julianjab/ia-flow/issues/122))

### Features

* **agent-selection:** whenText puede activar un agente por la conversación ([9eb711b](https://github.com/julianjab/ia-flow/commit/9eb711b00492b35659c260df23b02b50beb9eb31))
* el pipeline se configura con reglas sobre eventos, y un run puede detenerse y volver ([#122](https://github.com/julianjab/ia-flow/issues/122)) ([344f922](https://github.com/julianjab/ia-flow/commit/344f922f57653bf48338f96f18a62cb4bc30129e))
* **web:** el picker descubre agent-hosts, y el menú del server ya no los abre ([95b27b4](https://github.com/julianjab/ia-flow/commit/95b27b4e6f926d08321ae0e6f3d31ed820122d49))


### Bug Fixes

* **agent-action:** propagar el output del agente al evento run.finished ([#128](https://github.com/julianjab/ia-flow/issues/128)) ([7fb1a30](https://github.com/julianjab/ia-flow/commit/7fb1a30cfb736c313460dff56d7332bf911cd032))
* **agent-host:** renombrar las env vars del .env.example ([80be88b](https://github.com/julianjab/ia-flow/commit/80be88b04c9cc376b54c06a3ab499228801337be))
* **web:** el socket no se abre contra un agent-host, y sus logs no se cruzan ([31efa7c](https://github.com/julianjab/ia-flow/commit/31efa7c3887b087a00ca114598b393033b8f50a5))

## [0.3.0](https://github.com/julianjab/ia-flow/compare/v0.2.0...v0.3.0) (2026-08-31)


### Features

* **agent-host:** autenticar el self-registro contra un server protegido ([#123](https://github.com/julianjab/ia-flow/issues/123)) ([9ca5e9d](https://github.com/julianjab/ia-flow/commit/9ca5e9d2a50ce2e6abe0cc6a7b6657627d311015))
* **agent-host:** configurarlo con un YAML, como el runner ([#124](https://github.com/julianjab/ia-flow/issues/124)) ([bb5cf35](https://github.com/julianjab/ia-flow/commit/bb5cf35aed6dbd63a718cc39f3cc310dc6bf4c8b))
* **release:** un Dockerfile.example por app, generado y verificado en check ([51c6f2d](https://github.com/julianjab/ia-flow/commit/51c6f2d4c48e9df668b810b0ff998320df30b2b9))


### Bug Fixes

* **gateway:** el compose de ejemplo nunca completaba el registro en frío ([ccd40eb](https://github.com/julianjab/ia-flow/commit/ccd40ebdf439b413677c51725f348238aef5312b))

## [0.2.0](https://github.com/julianjab/ia-flow/compare/v0.1.0...v0.2.0) (2026-08-28)


### Features

* **desktop,web:** una sola app — la consola del gateway es una ruta más ([3dcd15b](https://github.com/julianjab/ia-flow/commit/3dcd15b35aab14d83fb3c29f76ced26cc1e30fcb))
* **executions:** trazas por usuario — assignee en la fila y en los filtros ([052e9d6](https://github.com/julianjab/ia-flow/commit/052e9d6614b7b45e0448bef97b4147013054bef4))
* **gateway:** los logs de un run remoto vuelven al daemon que lo despachó ([832bc20](https://github.com/julianjab/ia-flow/commit/832bc201f3c2b9d71b31649e8d4a8b83b2fa8b7b))
* **web,desktop:** tarjeta clickeable entera, borrar con confirmación, config propia ([5f6fc2f](https://github.com/julianjab/ia-flow/commit/5f6fc2f09457d84317fd030cef43a09e3fac5254))
* **web:** la lista de servers es config, y cada uno lleva su token ([d9ebd8b](https://github.com/julianjab/ia-flow/commit/d9ebd8bd9f8b3c6685fa81da8431435a33950d66))


### Bug Fixes

* **auth:** un x-ia-flow-token vacío descartaba el fallback a Bearer ([c4e254c](https://github.com/julianjab/ia-flow/commit/c4e254ca60a9b058dd30b505481e1b4a7f285d22))
* cuatro agujeros del token por server, y el reuso de puerto que nunca andaba ([b82e0d2](https://github.com/julianjab/ia-flow/commit/b82e0d2d2c3cd8741a46edc46574977dfde5afde))
* **desktop,web:** la app empaquetada se rompía al elegir el server "proxeado" ([159b5cd](https://github.com/julianjab/ia-flow/commit/159b5cd65500fc08f20c10e72aa97e9c00a0adc8))
* **desktop:** el bridge escribía [] sobre la lista de servers ([879625a](https://github.com/julianjab/ia-flow/commit/879625a9126e40da528bbc3ea9e3adbfdd919c24))
* **desktop:** el marcador se entregaba entero, y el 0600 no aplicaba al reescribir ([2ab3efd](https://github.com/julianjab/ia-flow/commit/2ab3efdb29bece8b409d5b9131181109c38656f7))
* **desktop:** el puente a los tokens sólo se expone a una página verificada ([9943859](https://github.com/julianjab/ia-flow/commit/9943859aac44911c2cd08ba120b2d8e02997489b))
* **desktop:** endurecer el bridge de tokens — permisos, navegación y CSPRNG ([e4358c1](https://github.com/julianjab/ia-flow/commit/e4358c168c0590f9172dea1c61bd27c0f58c7801))
* **desktop:** guardar servers era un no-op silencioso en la app empaquetada ([70021eb](https://github.com/julianjab/ia-flow/commit/70021ebf947540f03787b56b92c87702e048edf1))
* **desktop:** install.sh estaba roto — verificaba un gateway.html que ya no existe ([99b73e0](https://github.com/julianjab/ia-flow/commit/99b73e015aac14341293c508524c0974d8995065))
* **desktop:** no cargar en la ventana un puerto ocupado por otro ([4d506f1](https://github.com/julianjab/ia-flow/commit/4d506f19f2de888cbf09b55d5b1192a443bf8e9d))
* **gateway:** comparar el token en tiempo constante y aceptar x-ia-flow-token ([5c9fd6c](https://github.com/julianjab/ia-flow/commit/5c9fd6c2b29db9dcd9c6509a59d2f1b3347875e4))
* **gateway:** el cap del redrive medía caracteres y el receptor mide bytes ([0051f90](https://github.com/julianjab/ia-flow/commit/0051f909336971cea0135fe023fbf77aa0060968))
* **web:** el campo del token era inalcanzable justo cuando hacía falta ([109513d](https://github.com/julianjab/ia-flow/commit/109513d82fc841f88a4b21bffc8811d2a1a37184))
* **web:** el server proxeado quedaba sin token, y una URL a mano sin esquema ([24a17e8](https://github.com/julianjab/ia-flow/commit/24a17e87184ff442959fd9d17d226757629a9fc0))
* **web:** el token del server se filtraba a todos los demás hosts ([9e0dfbf](https://github.com/julianjab/ia-flow/commit/9e0dfbf566a4d017fa10cb8f36e91244d45facc5))
* **web:** el token horneado seguía filtrándose a todos los hosts ([694c9f7](https://github.com/julianjab/ia-flow/commit/694c9f7457bd3e9cb0ccecbf2317d0f47a99331d))
* **web:** la migración desde el formato viejo perdía servers ([13cddd5](https://github.com/julianjab/ia-flow/commit/13cddd5a45f830000e4da6b0ae6fe6e596f6459a))
* **web:** los servers agregados desaparecían al volver a la pantalla ([ef508bc](https://github.com/julianjab/ia-flow/commit/ef508bc8c08ede55aea715b6c4c74a530c664653))
* **web:** unir las dos listas hacía imposible borrar un server ([389aaad](https://github.com/julianjab/ia-flow/commit/389aaad357448a9b073048a6647a44230178296a))

## 0.1.0 (2026-08-28)


### ⚠ BREAKING CHANGES

* **server:** en un deploy, un valor del `runner.yaml` ahora le gana a uno guardado desde la pantalla del runner. Antes ganaba el de la pantalla.

### Features

* **agent-engine,tools:** resolver el destino del comentario por salida ([f23e9f1](https://github.com/julianjab/ia-flow/commit/f23e9f1951cb0adafe90c23badf28993fff646ce))
* **agent-engine:** loguear el issue como owner/repo#N en los skips del dispatcher ([ac77b70](https://github.com/julianjab/ia-flow/commit/ac77b701087ed45bbfebb18b9b86c2c4cbc3a39d))
* **agents:** cada salida declara cuándo usarla, y el editor valida su nombre ([9ce8f74](https://github.com/julianjab/ia-flow/commit/9ce8f74b1286cf603ab04a999c45dbb55c0f14b4))
* **build:** compilar server, runner y gateway a binarios standalone ([5495094](https://github.com/julianjab/ia-flow/commit/549509409a6b7d46f6bd35673ffba3af4780f5ac))
* **ci:** CD con conventional commits — publicar los cuatro artefactos ([5fb7885](https://github.com/julianjab/ia-flow/commit/5fb7885104306cb7d1b015baffea74cc31e81f33))
* **ci:** publicar el bundle como artefacto, no imágenes de contenedor ([6b77cb2](https://github.com/julianjab/ia-flow/commit/6b77cb27117b1e9a8c000a9c2bc155d908bb2cc7))
* **config:** que cada dueño declare qué variables tiene sentido configurar ([d16edf6](https://github.com/julianjab/ia-flow/commit/d16edf69939afcbc1003b6599c21600a8bd49c99))
* **containers:** imagen del runner — bundle en vez de copiar paquete por paquete ([3b93a18](https://github.com/julianjab/ia-flow/commit/3b93a188aa56cc6e730f440014e71d27e75b2040))
* **containers:** imagen para el server completo ([7686bfc](https://github.com/julianjab/ia-flow/commit/7686bfc4f46ef3b257d0fc840015b2361dfa5585))
* **db:** guarda en execution_logs lo que hace falta para cerrar un run ([a92dde5](https://github.com/julianjab/ia-flow/commit/a92dde5c9a3f66e0706d9e50da595e3a8f436e26))
* **deploys:** aplicar el destino de comentarios al pipeline de subscriptions ([3ab5051](https://github.com/julianjab/ia-flow/commit/3ab505134b34d70370a2ba27a0113988e6d7d6c3))
* **deploys:** bash_run pasa a deny-list — se permite todo y se deniega lo peligroso ([33c2cce](https://github.com/julianjab/ia-flow/commit/33c2ccedf4e8e5385b0cabfabaed9e2bc909360a))
* **deploys:** el implementer valida la base del repo y se bloquea solo si ya estaba rota ([3c1ce90](https://github.com/julianjab/ia-flow/commit/3c1ce90c894d137f4290ead901d0805711248519))
* **deploys:** los agentes que leen jerarquía usan list_sub_issues_brief ([bd2bb5c](https://github.com/julianjab/ia-flow/commit/bd2bb5c92d465ded5d3a905a12f1e442eb1397a1))
* **deploys:** partir Refine por Task Type — épicas funcionales se desglosan en sub-issues por repo ([7ead954](https://github.com/julianjab/ia-flow/commit/7ead954564656434a652d12318cc64a0a7d08189))
* **deploys:** refiner e implementer corren sobre la imagen containers/runner ([0829d0a](https://github.com/julianjab/ia-flow/commit/0829d0a37e602fba92f5b61ea8ec29aad266d1d7))
* **deploys:** registrar los repos de la-haus más usados en subscriptions-pipeline ([59ef37e](https://github.com/julianjab/ia-flow/commit/59ef37e7d20cddd4356a69af03609ecac708a580))
* **deploys:** regla transversal — CLAUDE.md, AGENTS.md y subagentes del repo mandan ([f203f50](https://github.com/julianjab/ia-flow/commit/f203f50024178210433ac7618e7ade798a90d326))
* **deploys:** reviewer único reemplaza a ci-watcher + e2e-tester y es dueño del PR ([e3ccbf3](https://github.com/julianjab/ia-flow/commit/e3ccbf363a4c4ea76563e72860f08623945efd18))
* **deploys:** subscriptions-pipeline corre sobre la imagen containers/runner ([0715936](https://github.com/julianjab/ia-flow/commit/07159366ccbb2f08a823e4340fa03a356022e28e))
* **deploys:** sumar infra (eks, platform-infrastructure) y repos de agentes al roster ([e59e960](https://github.com/julianjab/ia-flow/commit/e59e960c44d42c3feee441fa330cc663258cb9f1))
* **deploys:** un runner.yaml por instancia, reemplazando los 4 YAML sueltos ([ad82357](https://github.com/julianjab/ia-flow/commit/ad823578cf23499e202b8a3bcf857e6c387f3ee7))
* **desktop:** apps de Electron, con ventana propia en vez de Terminal ([d2fb955](https://github.com/julianjab/ia-flow/commit/d2fb95571a6389d42f6d245f9807fc71dcfb4e21))
* **desktop:** arte propio para IA Flow Gateway ([3542b48](https://github.com/julianjab/ia-flow/commit/3542b48388a75505cec468c3512ad3f4cdd75d15))
* **desktop:** empaquetar IA Flow.app como .dmg distribuible ([563d811](https://github.com/julianjab/ia-flow/commit/563d811ff4d9e90e70b0aa67d9a397b3e5dab482))
* **desktop:** íconos propios y la ventana del gateway ya no pide token ([13910bb](https://github.com/julianjab/ia-flow/commit/13910bba10d02ca724c810954748185d146cc0ed))
* **desktop:** la app del gateway sirve su consola desde el bundle de la web ([7aed49c](https://github.com/julianjab/ia-flow/commit/7aed49c05800aa2b037df18c1cd1b014a80b4eab))
* **desktop:** un ícono por modo en el Dock y en el bundle ([ad08470](https://github.com/julianjab/ia-flow/commit/ad0847069bca87e2db7591fd4817671f87988705))
* **dispatch:** caps de concurrencia por proyecto, agente, provider y gateway ([793031f](https://github.com/julianjab/ia-flow/commit/793031f886aef8f158f16074387da620f3a3de2f))
* **engine:** el cierre de un run sobrevive al reinicio del daemon ([50fce1d](https://github.com/julianjab/ia-flow/commit/50fce1db061c9b910f70ab44812ad5dd3cc1e875))
* **engine:** evaluar whenText como quinto filtro de selección de agente ([220fbba](https://github.com/julianjab/ia-flow/commit/220fbba5f39e3958c85848e5723c285baa5fcfe9))
* **engine:** pool de providers por comodín — oferta/claim al estilo webhook ([23610d1](https://github.com/julianjab/ia-flow/commit/23610d15d699ecf3639a4c226b174060d013245c))
* **engine:** salidas con nombre en lugar de onFinish/onError ([17fd8ad](https://github.com/julianjab/ia-flow/commit/17fd8ad0573a6cc2a5e3f5313dc70db7d69e65d9))
* **figma:** comando auth:figma para el login por browser ([9c29923](https://github.com/julianjab/ia-flow/commit/9c299239a674d210502de80ec6567c05543efa4c))
* **figma:** credencial OAuth con PKCE para el MCP remoto de Figma ([826f2ac](https://github.com/julianjab/ia-flow/commit/826f2acc1f8a4faead55d2d07638eab3160693a7))
* **gateway:** API de workspace editable + CORS, y la pantalla deja de vivir acá ([eb7ef4c](https://github.com/julianjab/ia-flow/commit/eb7ef4cd6885815ddb15e1379cc936650b32a4ba))
* **gateway:** campo assignee en las reglas de admisión ([4e3cb90](https://github.com/julianjab/ia-flow/commit/4e3cb907a78a5a74f838899a4d7ffcc629a361e5))
* **gateway:** elegir el provider desde la pantalla, sin reiniciar ([549614f](https://github.com/julianjab/ia-flow/commit/549614fc585180eb7237690c6d0c42db92e5db5f))
* **gateway:** elegir servers de registro y reglas de admisión desde la pantalla ([ef834c2](https://github.com/julianjab/ia-flow/commit/ef834c2b1bd28365a9fb9b77907d0c271bdf64f3))
* **gateway:** habilita tmux-claude e iterm-claude ([d89ab70](https://github.com/julianjab/ia-flow/commit/d89ab70cf01f4835cc98de83c3c634445fac4447))
* **gateway:** la URL del daemon la pone el gateway, no el server ([38ea62b](https://github.com/julianjab/ia-flow/commit/38ea62b3d9f15d419f1ef6fa4ed863e00a1e6c74))
* **gateway:** los logs también van a un archivo, no sólo a stdout ([4ee0cae](https://github.com/julianjab/ia-flow/commit/4ee0cae7429c95bb098e5cacb3a9cb5a1c483c12))
* **gateway:** reglas de admisión sobre la tarea, no sólo el contador ([497d651](https://github.com/julianjab/ia-flow/commit/497d651896fca0d01a52afb530c2e06f5aa3f119))
* **gateway:** sumar las deps del bridge OTel ([d8151da](https://github.com/julianjab/ia-flow/commit/d8151da767e0057fdf141e939a06008b2d0700dd))
* **gateway:** tail del archivo de log en la pantalla, con filtro ([103bc15](https://github.com/julianjab/ia-flow/commit/103bc155ea799c8b9932c6c8ad9baffbc02f17f8))
* **gateway:** un tercer sink que manda los logs a un collector OTLP ([e363e26](https://github.com/julianjab/ia-flow/commit/e363e26f6db895289c52684afcad36eeb0a4b78f))
* **gateway:** una pantalla para ver qué expone y cuánto está corriendo ([00a2072](https://github.com/julianjab/ia-flow/commit/00a20725a69ea5ca73b11442ffa0f2317830b9f1))
* **gateway:** una sola URL — la de vuelta se descubre sola ([9fff694](https://github.com/julianjab/ia-flow/commit/9fff694ebd16c753654cd69ef8b92ecd87696dd1))
* **github-auth:** tres estrategias de credencial de GitHub ([0c5b870](https://github.com/julianjab/ia-flow/commit/0c5b870cddd2eca4d2310cd4d46cd75e1bc6d1ec))
* **github-issues:** expone Assignees y Repository en getFields ([50e8284](https://github.com/julianjab/ia-flow/commit/50e8284e79c76465012616b618fce78c1d6440f9))
* **github-issues:** guardar el hilo de Slack en el cuerpo del issue ([5a2a8f9](https://github.com/julianjab/ia-flow/commit/5a2a8f970fd7e5608e77311dc8f42aa2f00f23a7))
* **github-project:** la marca de "agente trabajando" es configurable por proyecto ([f275aae](https://github.com/julianjab/ia-flow/commit/f275aaee032a224bf39dfb2f545c7c39430c2a44))
* **github:** preservar los errores de GraphQL como datos, no como texto ([4d0357f](https://github.com/julianjab/ia-flow/commit/4d0357faa917afc6f42902f963ffe2f03e27aaf2))
* **issue-sources:** la conversación de una task incluye sus PRs abiertos ([49f3d0f](https://github.com/julianjab/ia-flow/commit/49f3d0fe7f0c6ef95a870d330121e130d5494e77))
* **issue-sources:** loguear en debug el id del issue que cada source skipea ([3c23031](https://github.com/julianjab/ia-flow/commit/3c230316db281ab9bf92c6a531e5a73a723738e4))
* **issue-sources:** renombrar el kind 'github' a 'github-projects' ([d5b7244](https://github.com/julianjab/ia-flow/commit/d5b72446b36e063afa75460c9f402c00d6e76e26))
* **launcher:** app aparte para levantar sólo el gateway ([ba00203](https://github.com/julianjab/ia-flow/commit/ba0020360d4a802e826a95ab9c96e5f55aa57563))
* **launcher:** app de macOS que levanta la web + gateway con un clic ([7f1aabf](https://github.com/julianjab/ia-flow/commit/7f1aabf6a047d07149f8ed438a7bde3e68c6666e))
* memoria persistente por agente, expuesta como tools memory_* ([#96](https://github.com/julianjab/ia-flow/issues/96)) ([003384b](https://github.com/julianjab/ia-flow/commit/003384b85ae543196ec1fd030ade86284a06e9ea)), closes [#93](https://github.com/julianjab/ia-flow/issues/93)
* **migrations:** reparar las DBs que quedaron sin session_kind/session_id ([11a8e09](https://github.com/julianjab/ia-flow/commit/11a8e099f764b0a38fbbb160fc757f20ec44e108))
* **providers:** etiquetar la sesión con el agente y la task, no sólo el título ([26d845c](https://github.com/julianjab/ia-flow/commit/26d845cea48404b680fd43a05d04f4700ccafc7b))
* **providers:** la URL del daemon viaja con el input, no se asume localhost ([fd15b48](https://github.com/julianjab/ia-flow/commit/fd15b48ab6754039132b0ba2c82fceffb0d0b323))
* **remote:** la sonda de capacidad manda las pistas de la tarea ([297d0cb](https://github.com/julianjab/ia-flow/commit/297d0cba90521029313b61ffefa2b100396542cc))
* **runner:** `remoteProviders` para apagar el self-registro de gateways ([1378395](https://github.com/julianjab/ia-flow/commit/137839552ede25041a316c70c4c51d6d9d2ecfc0))
* **runner:** carpetas agents/, repos/ y projects/ junto al runner.yaml ([87c86ff](https://github.com/julianjab/ia-flow/commit/87c86ffd1d613c380d6f6eb7df749ac1027efc6e))
* **runner:** el reviewer ya puede correr ruff y pytest de verdad ([0d3cd9a](https://github.com/julianjab/ia-flow/commit/0d3cd9a24b0a0a08c33a10a8a8a7a814355df387))
* **runner:** hacer el provisioner de workspace opt-in por deploy ([72ef921](https://github.com/julianjab/ia-flow/commit/72ef92143e7ffda36d63d7b02e0ac53c05d026b5))
* **runner:** montar el PEM de la GitHub App ([f54b8bb](https://github.com/julianjab/ia-flow/commit/f54b8bbbf008ba2a2452196d5cdef140500707fe))
* **runner:** OTel declarable desde el runner.yaml ([6925157](https://github.com/julianjab/ia-flow/commit/69251574eff7b76b99a5471cfd7a75a04d0d9b61))
* **runner:** proteger la API completa con IA_FLOW_API_TOKEN ([595d33b](https://github.com/julianjab/ia-flow/commit/595d33b605af60294538b06ca8e7191f149a0008))
* **runner:** una subcarpeta por proyecto dentro de agents/ y repos/ ([91e5549](https://github.com/julianjab/ia-flow/commit/91e554922e743a93ac4f89b9031a4e9572b6238c))
* **scripts:** importar la config de un deploy `runner` a SQLite ([b4b145d](https://github.com/julianjab/ia-flow/commit/b4b145df3a32e59a2168a591b442a5b602aef797))
* **server,gateway:** cablear las credenciales de GitHub en los dos hosts ([556950e](https://github.com/julianjab/ia-flow/commit/556950edbd210aecf07a97c5988a99ea45e1b76d))
* **server:** add a per-agent drill-down behind the health panel ([4451b67](https://github.com/julianjab/ia-flow/commit/4451b67f2bb2ed4806ffd84dec41b8319d8b9682))
* **server:** armar el sink OTel también con el endpoint guardado en la UI ([8e0adf7](https://github.com/julianjab/ia-flow/commit/8e0adf7cbb0e4c6f7063b5419a5382c7a476d27b))
* **server:** backfill duration and failure class for pre-045 runs ([0440247](https://github.com/julianjab/ia-flow/commit/0440247a539feb99d4d59d610d36b144d90ac285))
* **server:** cargar el runner.yaml y cablear el container contra él ([96eec27](https://github.com/julianjab/ia-flow/commit/96eec27f77ca89d0ef412042d08634265a0cc0cb))
* **server:** Configuración muestra sólo lo que este proceso usa ([a989206](https://github.com/julianjab/ia-flow/commit/a989206467b244994620628e84f036ba98a9cf37))
* **server:** dejar el endpoint OTLP editable desde Configuración ([2a6be1f](https://github.com/julianjab/ia-flow/commit/2a6be1f20071a078063b2180e718d0705a2dd801))
* **server:** el entorno del proceso le gana a lo guardado en la DB ([b0d3818](https://github.com/julianjab/ia-flow/commit/b0d3818213f63957754a2fb1d45c8f1fddf2e12c))
* **server:** entrypoint por flavor — main.ts elige full o runner ([f0048b4](https://github.com/julianjab/ia-flow/commit/f0048b44eac9907dcccea86bbb3c138783d9db03))
* **server:** expone los knobs del sondeo de salud en el catálogo de env vars ([9dc78c2](https://github.com/julianjab/ia-flow/commit/9dc78c21618d117faea9cc7cb4e77b660093da27))
* **server:** exponer de dónde salió el valor de cada env var ([040b27f](https://github.com/julianjab/ia-flow/commit/040b27fa4e2d2e2b3b9a75e9a6491b2cb6ab453f))
* **server:** exponer la config de auth de GitHub en Settings ([42254a8](https://github.com/julianjab/ia-flow/commit/42254a858589d846b7762e15f34e91fb457d4a62))
* **server:** IA_FLOW_FATAL_POLICY — sobrevivir o salir tras un fatal ([dbd37d9](https://github.com/julianjab/ia-flow/commit/dbd37d9c39cabaad2c3fe25dcdf9514e179011ac))
* **server:** los repos YAML aceptan datos ya parseados, no sólo un path ([fcbf951](https://github.com/julianjab/ia-flow/commit/fcbf9515c43cbc01516449180034594d36381252))
* **server:** mandar los logs a un collector OTLP sin tocar los otros cuatro sinks ([9062f9a](https://github.com/julianjab/ia-flow/commit/9062f9a4b340dff67143587ebb57a95c574eff60))
* **server:** marcar el origen de cada comentario en {{task.comments}} ([7ad9d14](https://github.com/julianjab/ia-flow/commit/7ad9d14038037f9da9d57c514502ee1f8757bbb7))
* **server:** resolver ${FIGMA_TOKEN} con la credencial de Figma ([2470746](https://github.com/julianjab/ia-flow/commit/247074650c6979030943c1fce7780c5bb392a47b))
* **server:** un fallo no capturado cancela el run, no mata el daemon ([9c62905](https://github.com/julianjab/ia-flow/commit/9c629057ac127d896fac2723fb78a5e11f3de044))
* **server:** un provider remoto existe sólo mientras su gateway contesta ([4cd4d6e](https://github.com/julianjab/ia-flow/commit/4cd4d6eb22ea61fc1fed8298a03faf661e2a9f49))
* **shared:** contrato de credenciales para integraciones externas ([bf0f970](https://github.com/julianjab/ia-flow/commit/bf0f9707583db2a826ab8922c292b89918aea6f8))
* **shared:** contrato de salud para providers remotos ([c3244c6](https://github.com/julianjab/ia-flow/commit/c3244c6fc55a4d27c3883ecb794632af53dc03df))
* **shared:** contrato de variables configurables declaradas por su dueño ([17574ed](https://github.com/julianjab/ia-flow/commit/17574ed35523e19d3824fd79cb4a80c3b783c084))
* **shared:** contrato del runner.yaml, archivo único del flavor runner ([9a94031](https://github.com/julianjab/ia-flow/commit/9a94031e486f8e0d7a9ff9348fb266d613ecc88f))
* **shared:** declarar dónde vive el comentario de cierre de un run ([b54c3db](https://github.com/julianjab/ia-flow/commit/b54c3db8ad1977787e9f3f3ef30a04e451681030))
* **slack-review:** contrato de pedido de review — CI del PR, reviewers y hilo por source ([ef6f95a](https://github.com/julianjab/ia-flow/commit/ef6f95ae394aa99c42b6294e7d22af2c6b6727df))
* **slack-review:** endpoint, use-case y tool para pedir review en Slack ([35016f5](https://github.com/julianjab/ia-flow/commit/35016f5faae00a52f2999cbfe606e71bdccecbc8))
* **slack-review:** plantillas de mensaje configurables por repo/proyecto ([#79](https://github.com/julianjab/ia-flow/issues/79)) ([8795b62](https://github.com/julianjab/ia-flow/commit/8795b62bcb196e2aab5ebdb06b30e241ada9af99))
* **tmux:** la sesión corre en background; abrir iTerm es opt-in ([a4e1009](https://github.com/julianjab/ia-flow/commit/a4e1009c8446a3e71ce308c476f04085133b9315))
* **tools:** el cierre de un run se acepta siempre, y no pisa un run nuevo ([73c51d9](https://github.com/julianjab/ia-flow/commit/73c51d9409d92333f16f96a870890557c3096044))
* **tools:** list_sub_issues_brief — índice de sub-issues sin bodies ([71f4df6](https://github.com/julianjab/ia-flow/commit/71f4df6e6598839d904b63f257d5a4173aad2e68))
* **tools:** responder y resolver review threads de un PR ([14bbf0b](https://github.com/julianjab/ia-flow/commit/14bbf0bc5cbb96d8dcfe1aec86406c486483df58))
* **web:** botón "Solicitar review" en la tarjeta y config de Slack colapsable ([63724d6](https://github.com/julianjab/ia-flow/commit/63724d685f8cce5b44b4061801160c98d9d7e58b))
* **web:** campo de criterio en texto libre en la activación del agente ([39aa9af](https://github.com/julianjab/ia-flow/commit/39aa9af90f7d10e1517ce7bd5296b003be0c42b4))
* **web:** checkbox para abrir la sesión de tmux en iTerm ([c3583b1](https://github.com/julianjab/ia-flow/commit/c3583b137e5572c6a6de5ba2234f88217890d9a4))
* **web:** consola de gateway como segundo entry de Vite ([081b5df](https://github.com/julianjab/ia-flow/commit/081b5df723e948415d8f65b4a292d7d7bc67ebbb))
* **web:** edita los caps de concurrencia desde la UI ([92be872](https://github.com/julianjab/ia-flow/commit/92be8727b8d67075554edcddd3624b69f2c97183))
* **web:** editable multi-provider selector with fallback order ([e86dced](https://github.com/julianjab/ia-flow/commit/e86dced22ed8d51ee5e4624056c0b96b2c40c737))
* **web:** editar desde la UI dónde comenta cada agente y cada salida ([7061c13](https://github.com/julianjab/ia-flow/commit/7061c130ba5ec48d2ccfb0d8e191681aa8bcabb5))
* **web:** el `when` de un candidato de provider ahora se edita desde la UI ([ce3ab4f](https://github.com/julianjab/ia-flow/commit/ce3ab4ff4476ea7589085607eafc4f2865eb11ae))
* **web:** elegir la marca de trabajo desde el catálogo de la fuente ([60b65c5](https://github.com/julianjab/ia-flow/commit/60b65c5f349ab2087c39a6367827f5edb12f4c64))
* **web:** expand an agent row into its detail panel ([441a653](https://github.com/julianjab/ia-flow/commit/441a653bed6fe63daf315e2b32e9c463d209843e))
* **web:** filtros del listado de tareas — status, con PR, mergeado, con branch ([#78](https://github.com/julianjab/ia-flow/issues/78)) ([7a351c8](https://github.com/julianjab/ia-flow/commit/7a351c8e8ca56271008b4e4d70aa993b43868293))
* **web:** la app puede escuchar a un server distinto del que la sirve ([9f4668e](https://github.com/julianjab/ia-flow/commit/9f4668e2c42683388385ca24be47d0ee5b7a4b68))
* **web:** mandar x-ia-flow-token cuando el server exige token ([e10c0a1](https://github.com/julianjab/ia-flow/commit/e10c0a17c58fc258cdaf25868608088048d5e1de))
* **web:** mostrar de dónde viene el valor de cada variable de entorno ([e1b6fed](https://github.com/julianjab/ia-flow/commit/e1b6fed3c577f6477a6347360254e2ea5fae8609))
* **web:** mostrar y poder copiar la identidad real de canal y reviewers ([8048f83](https://github.com/julianjab/ia-flow/commit/8048f8386f6ac3cb63c3f8db911f181df9edaa71))
* **web:** muestra la salud de cada provider remoto y deja sondearla ([b2e636e](https://github.com/julianjab/ia-flow/commit/b2e636e360c683ce9b437734fa9f24fde40df7e0))
* **web:** name the sources GitHub Projects and GitHub Repo in the UI ([b82f183](https://github.com/julianjab/ia-flow/commit/b82f1837a0ad838dc04a7e777302bf3559e2984c))
* **web:** pantalla de inicio para elegir qué server ver ([6106809](https://github.com/julianjab/ia-flow/commit/610680956473eb7e5b0b78817bf8907b3148becb))
* **web:** recupera la card de logs en la consola del gateway ([6248004](https://github.com/julianjab/ia-flow/commit/6248004cd1227a8b2b730672e88775fa954cf0ac))
* **web:** reflejar que el entorno gana sobre lo guardado ([7be4255](https://github.com/julianjab/ia-flow/commit/7be4255af25a3567b1fc562a2b191b229a90f447))
* **web:** selector de gateways — la consola recuerda varios y sondea cuáles corren ([98919bb](https://github.com/julianjab/ia-flow/commit/98919bbaa4579fe0eb4dfebb274b80ce0a1e4a0b))
* **web:** volver alcanzables los módulos que el "+N más…" escondía ([#74](https://github.com/julianjab/ia-flow/issues/74)) ([d2195c8](https://github.com/julianjab/ia-flow/commit/d2195c8da3a3d9ad25e5b4dac9acc88db8035b96))


### Bug Fixes

* **ci:** carrera entre los dos jobs por la misma Release, y dos URLs mentirosas ([f64e4c3](https://github.com/julianjab/ia-flow/commit/f64e4c35a43f1b0777e5d1d7c1f0020c7a84c53f))
* **ci:** el Dockerfile.example que publicábamos no arrancaba ([aac4d73](https://github.com/julianjab/ia-flow/commit/aac4d73b485c60fe3cc587345042c0537c66caac))
* **ci:** mergear el Release PR no publicaba nada, y fallaba en silencio ([31095b0](https://github.com/julianjab/ia-flow/commit/31095b0b33bfabaf1ee5d36b22a46e5b486a1105))
* **ci:** pinear Bun a 1.1.30 — latest (1.4.0) rompe [@memoize](https://github.com/memoize) y dos tests del logger ([#81](https://github.com/julianjab/ia-flow/issues/81)) ([bf6aa4f](https://github.com/julianjab/ia-flow/commit/bf6aa4f043d0a14fa69ad97361f0b38f2f9941c9))
* **ci:** un rebuild por workflow_dispatch pisaba latest con una versión vieja ([58ce9a6](https://github.com/julianjab/ia-flow/commit/58ce9a60e31b545454c16b4fc3adfac2a9dd5611))
* **containers:** la imagen del gateway no construía — dejar de enumerar paquetes ([8c3ac47](https://github.com/julianjab/ia-flow/commit/8c3ac4721b00e0a7dc09183c1e6c94b1889ee72c))
* **containers:** los .env de deploys/ entraban al contexto de build ([a429079](https://github.com/julianjab/ia-flow/commit/a429079a578cbfcf2b56f7623d40a9fedb4820fb))
* **containers:** pinear Bun — las imágenes se construían con la versión rota ([509f76e](https://github.com/julianjab/ia-flow/commit/509f76e76be31400d7a3ad34905dcef0130604fc))
* **db:** recuperar la columna que la 048 se saltó a mitad de camino ([7348519](https://github.com/julianjab/ia-flow/commit/7348519fe3dad5ea19a14b8a192b7c4006c9dcaa))
* **deploys,desktop:** una URL que no resuelve y un comentario que mentía ([f9f48bb](https://github.com/julianjab/ia-flow/commit/f9f48bbe234ec9e7a43ca2f715c8fa1185e21b26))
* **deploys:** cerrar esquemas no-HTTP en el envío por git y el orden de flags de rm ([c5fd32c](https://github.com/julianjab/ia-flow/commit/c5fd32c6e1a7d88e86b259ddeaf1f73b285c9d4a))
* **deploys:** cerrar las formas refspec y `rm -f -r` en el deny-list ([5cf7b81](https://github.com/julianjab/ia-flow/commit/5cf7b8199a058664667ac5e33f36d10b33758c0a))
* **deploys:** corregir la config de review en Slack del repo subscriptions ([972eebd](https://github.com/julianjab/ia-flow/commit/972eebd0d8bba5faaf4f13abab0c3fab7974fdea))
* **deploys:** cubrir --receive-pack y los flags cortos combinados de rm ([2e37ee8](https://github.com/julianjab/ia-flow/commit/2e37ee8a12beb99a035f24730cfbbc8c4f965169))
* **deploys:** cubrir rm -R y la url del remote en el token 4 ([129fef4](https://github.com/julianjab/ia-flow/commit/129fef429066b7cc6bd14051af5151f9b8144437))
* **deploys:** denegar `rm` entero y admitir que los wrappers no son exhaustivos ([24f070e](https://github.com/julianjab/ia-flow/commit/24f070e332a971a477df3e7e4b9e124feda15ae7))
* **deploys:** denegar `terraform init` entero y cerrar el canal de salida por git ([df2f15e](https://github.com/julianjab/ia-flow/commit/df2f15e83542820f154276efbd510a7641b83303))
* **deploys:** denegar interpretes de shell en bash_run ([d1738f4](https://github.com/julianjab/ia-flow/commit/d1738f400e91247e7efe999a82e6c97e5d5e355c))
* **deploys:** el refiner pasa {{task.repo.name}} a list_sub_issues_brief, no {{task.repos}} ([68dec56](https://github.com/julianjab/ia-flow/commit/68dec56530207b1984719c9942ee52cccb8be99c))
* **deploys:** inlinear los system prompts que quedaron con el alias colgando ([192ba71](https://github.com/julianjab/ia-flow/commit/192ba71c8494a2f23a532668ea82f014c0de7647))
* **deploys:** montar las carpetas por sección de subscriptions-pipeline ([d1b6456](https://github.com/julianjab/ia-flow/commit/d1b6456b79caac9181897ae163157df57738f645))
* **deploys:** permitir `terraform init -backend=false` en el allowlist de bash_run ([5bf37cc](https://github.com/julianjab/ia-flow/commit/5bf37ccae7ffc8f6d5643d3bc9bbcfa72feb8189))
* **deploys:** presupuestar la lectura de jerarquía — el body del padre es el índice, no se leen todos los hermanos ([2b286fc](https://github.com/julianjab/ia-flow/commit/2b286fc4bddfd59cc5e57d92845e2e0dfbe41c86))
* **deploys:** replicar las variantes `rm -R` al reviewer ([a971530](https://github.com/julianjab/ia-flow/commit/a971530dd063195f39080be77da1fda5e2b1998e))
* **deploys:** restaurar la garantia de `terraform init` y dejar de sobre-prometer ([a9aa4bc](https://github.com/julianjab/ia-flow/commit/a9aa4bc4ee9f90fc0f7a17b832874976b60701a4))
* **deploys:** salida propia para el CI pendiente del ci-watcher ([c4594df](https://github.com/julianjab/ia-flow/commit/c4594dfaa252b3b1583470fd00eed60df6a916c6))
* **deploys:** terraform init -backend=false pasa a forma exacta en el allowlist ([7788bf1](https://github.com/julianjab/ia-flow/commit/7788bf1d8c9ed073277ca4d686d65b8903ad97be))
* **desktop:** apuntar el gateway a su entrypoint real y separar dev de empaquetado ([98320e0](https://github.com/julianjab/ia-flow/commit/98320e0207c92b56b9bf93dbc47e055189ad66ef))
* **desktop:** la app del gateway apuntaba a un entrypoint inexistente ([f0a6c27](https://github.com/julianjab/ia-flow/commit/f0a6c270c6c9df7181efd3c4f9e779da31f0f6c0))
* **desktop:** la app no abría si había quedado un Vite huérfano ([b14478d](https://github.com/julianjab/ia-flow/commit/b14478d5dcfeddcc06f51f4c8482c887e934b334))
* **dispatch:** confirm session death and cool down before redispatching a task ([4612bb8](https://github.com/julianjab/ia-flow/commit/4612bb801e1fec030f9768d489531d66b37d68dd))
* **dispatch:** diferir el delivery que llega con el run de esa task aún en vuelo ([#87](https://github.com/julianjab/ia-flow/issues/87)) ([acd2c70](https://github.com/julianjab/ia-flow/commit/acd2c7004f4b1520ee25228768ce1a77b455720f)), closes [#82](https://github.com/julianjab/ia-flow/issues/82)
* **dispatch:** el backlog se re-arma solo cuando la capacidad sigue llena ([c01de62](https://github.com/julianjab/ia-flow/commit/c01de62f53677f9e951baebc2c0aeaa2205be6f2))
* **dispatch:** ration the concurrency cap by running agents, not evaluations ([c547c73](https://github.com/julianjab/ia-flow/commit/c547c7318fb4d4c12a9caea89a0b644088659ab5))
* **dispatch:** treat a cap of 0 as unset instead of freezing every dispatch ([4adca09](https://github.com/julianjab/ia-flow/commit/4adca09ab92f184f6b567edd283f12830618e883))
* **docker:** copia packages/workspace en las imágenes de runner y gateway ([3066ee2](https://github.com/julianjab/ia-flow/commit/3066ee2ce5e3bb1d6ec4145a639c4bb8a907ca24))
* **engine:** ante la duda sobre qué ejecución cierra, no cerrar ninguna ([7bc75bc](https://github.com/julianjab/ia-flow/commit/7bc75bc81398cb39d231a224269e1fa76f25650a))
* **engine:** difiere el dispatch si el provider no está registrado ([013d646](https://github.com/julianjab/ia-flow/commit/013d646be7e72990361c8f388f1b8e797345b02a))
* **engine:** elegir la ejecución entre las abiertas, y no perderla por el límite ([da690da](https://github.com/julianjab/ia-flow/commit/da690da35078137cbc28636358e6d6df6a9e64ff))
* **engine:** mostrar a un agente los comentarios desde su última corrida ([4b5b0c7](https://github.com/julianjab/ia-flow/commit/4b5b0c7563f52064e15561fbd3061a8d8159e1bf))
* **engine:** que el cierre no cierre la ejecución de otro run ([8891973](https://github.com/julianjab/ia-flow/commit/8891973b514317b9d8faac4e870db9b675283490))
* **engine:** soltar el run cuando la liveness queda en duda, y no sondear al apagar ([a17410d](https://github.com/julianjab/ia-flow/commit/a17410d7238e66221aad97b76f90ffe54134d464))
* **engine:** un cierre repetido no vuelve a comentar ni a transicionar ([9892826](https://github.com/julianjab/ia-flow/commit/9892826d6a1deaec94eba215ecd3bee79d6bb201))
* **engine:** un repo sin registrar sólo frena al agente que escribe ([694622e](https://github.com/julianjab/ia-flow/commit/694622ef6d608c67ae16bde8f9d7bc2f6f5acd31))
* **figma:** cerrar los tres agujeros que dejó el fail-open del refresh ([b98b81d](https://github.com/julianjab/ia-flow/commit/b98b81d547eaa539470e6ba60ef526c90bacdca4))
* **figma:** la sesión sin refresh token degrada, no tumba el run ([cc4cc68](https://github.com/julianjab/ia-flow/commit/cc4cc6824127a55b390b17cd6b568bed9d013f89))
* **figma:** leer la sesión tampoco puede tirar, ni aterrizar en el CWD ([5d41031](https://github.com/julianjab/ia-flow/commit/5d41031d608f395efd7acbeb69237a8240b2a7ce))
* **figma:** no romper el dispatch ni tragarse FIGMA_TOKEN del env ([070decb](https://github.com/julianjab/ia-flow/commit/070decb81babb20486a70e74235ab99aa8474dee))
* **figma:** soltar la sesión muerta, validar --port y alinear la doc ([8e668e1](https://github.com/julianjab/ia-flow/commit/8e668e1f0866e91b26e6a9c0f01a0de3f6761360))
* **gateway:** apagado ordenado de verdad — el logger no es dueño del proceso ([8a83ef7](https://github.com/julianjab/ia-flow/commit/8a83ef7e8052e3691ce3a3cfa8a0f90ae4e29f68))
* **gateway:** decir "ahí no hay un server" en vez de repetir su 401 ([d66de87](https://github.com/julianjab/ia-flow/commit/d66de878680f8abfd24a2c7363fdf23d3923221a))
* **gateway:** el loop de tools no logueaba nada ([628a99c](https://github.com/julianjab/ia-flow/commit/628a99ccdc742d42cd0f54d9b7dd43d862351be0))
* **gateway:** el registro decía "ok" cuando venía fallando, y borraba el bueno ([d275d1f](https://github.com/julianjab/ia-flow/commit/d275d1fb81b36df4eb0dc22520e3a20ed8bae672))
* **gateway:** los stubs de Log no tenían child(), y el typecheck quedó rojo ([1479354](https://github.com/julianjab/ia-flow/commit/147935446e87c20e8dd04569bafcc14761391c5b))
* **gateway:** registrar los handlers de señal antes del self-registro ([5ee5065](https://github.com/julianjab/ia-flow/commit/5ee5065772fe490dd727c159e034fc8455ab08bf))
* **gateway:** reponer la registración si el reemplazo falla ([7437295](https://github.com/julianjab/ia-flow/commit/7437295ff0803ea75c6a93cf813a510644359f2b))
* **github-auth:** que auto no cambie de identidad en silencio ni reviente por un típo ([2e0ea3f](https://github.com/julianjab/ia-flow/commit/2e0ea3f54a271938e29e339e628216558ef46abe))
* **github-auth:** que un .pem ilegible no se lleve puestas las otras estrategias ([f5285dc](https://github.com/julianjab/ia-flow/commit/f5285dc05e2560e0564cac2b1dc06f64e04d3acb))
* **github-auth:** que un secreto roto no envenene ni frene el proceso ([bdd16ef](https://github.com/julianjab/ia-flow/commit/bdd16efdd03914af6c0b9410e90066b512ff3fc0))
* **github-issues:** re-leer el body antes de guardar el link del hilo ([cb823f5](https://github.com/julianjab/ia-flow/commit/cb823f5762d0d2981d9d5fc8931163d5d62206ac))
* **github:** un item borrado es null en el lookup por id, no una excepción ([fe736bb](https://github.com/julianjab/ia-flow/commit/fe736bbbc3fb0fe63c6ae9c1fef4949cf340e9fc))
* **issue-sources:** guarda de forma en listSubIssues + documentar el guard de git del engine ([0a4a6f1](https://github.com/julianjab/ia-flow/commit/0a4a6f1964529f8cadce0f7a3483c9da38b24d78))
* **issue-sources:** listSubIssues tira ante forma inesperada en vez de devolver [] ([2f1bce8](https://github.com/julianjab/ia-flow/commit/2f1bce8b2c81da46568ad83c10651c8eeae6338d))
* **issue-sources:** no dejar dos comentarios cuando el fallo viene de fail_task ([87a5a9b](https://github.com/julianjab/ia-flow/commit/87a5a9b8e33b2638963fe5a11f4a909bf3eed156))
* **launcher:** detecta el gateway vivo por HTTP, no bindeando el puerto ([1792281](https://github.com/julianjab/ia-flow/commit/1792281ed2cb898573f15611b17cbaac7680af43))
* **launcher:** el gateway ya no se reinicia solo al guardar un archivo ([72a9a6e](https://github.com/julianjab/ia-flow/commit/72a9a6ed95c0898af3dad067c602956faa72c4f1))
* **launcher:** no atribuyas un puerto a un container apagado ([7c03bd8](https://github.com/julianjab/ia-flow/commit/7c03bd86969ae41f7a9519ef8d11ba78c29d387f))
* **logs:** cerrar el size con más de un punto, y contar bytes al tailear ([498cce2](https://github.com/julianjab/ia-flow/commit/498cce226fdb633942881627402546e970aa7515))
* **logs:** flushear los sinks al apagar — sin worker, el flush es nuestro ([229affc](https://github.com/julianjab/ia-flow/commit/229affcf04e9754269194e70a85d75c15e2ffaab))
* **logs:** hacer que el techo de disco sobreviva a un reinicio ([ade0c33](https://github.com/julianjab/ia-flow/commit/ade0c3333deb1aeaff4394236090713e5df7fd54))
* **logs:** rechazar un size de 0, que apagaba la rotación en silencio ([c4c3f22](https://github.com/julianjab/ia-flow/commit/c4c3f22d21e1f9912485a427738c9b06c045e0e3))
* **logs:** rotar el daemon.log de verdad — el techo era un comentario ([20f6f0a](https://github.com/julianjab/ia-flow/commit/20f6f0ae4af3afbe6ad158809705017455bf5643))
* **logs:** sacar el worker de pino también del gateway ([f0cfcc7](https://github.com/julianjab/ia-flow/commit/f0cfcc77b16d8c964d03216f0c5538eb89bbfc0f))
* **logs:** sacar los worker threads del logger, que mataban al runner en un contenedor ([63c141e](https://github.com/julianjab/ia-flow/commit/63c141ec073fa5b691c3b5008560a7b0bc84c248))
* **logs:** sanear la config de rotación en vez de propagar valores inválidos ([ec8c7c3](https://github.com/julianjab/ia-flow/commit/ec8c7c3da4942dba2db6c5155a52d9c0a252afbc))
* **migrations:** hacer que hasColumn de la 023 detecte de verdad la columna ([5ab0124](https://github.com/julianjab/ia-flow/commit/5ab01246f8a42a3cb7ee642ab0d83a39c2d2e768))
* **providers:** liveness tri-estado — "no sé" deja de leerse como "muerta" ([07cd5dd](https://github.com/julianjab/ia-flow/commit/07cd5ddfb25ccb14c586a96ebaf6f4e8d38bd25f))
* **providers:** pexec rechaza en vez de tirar sincrónicamente y matar el daemon ([b41624f](https://github.com/julianjab/ia-flow/commit/b41624f8ab24cd19e129ecee0a5e62e96927f270))
* **providers:** un 503 del gateway difiere el issue, no falla el run ([33fe04f](https://github.com/julianjab/ia-flow/commit/33fe04f373b346c13c289b44d926bab5e2a94b8f))
* **remote:** timeout explícito en el POST /v1/run + logs de sonda y run ([10bd6f4](https://github.com/julianjab/ia-flow/commit/10bd6f40bcee43d360dff9c2d3cb5e1969f5f69f))
* **remote:** timeout real por AbortSignal y assignees conocido-vacío rechaza ([868b58a](https://github.com/julianjab/ia-flow/commit/868b58ac1232e43b03d0d37fab2f27fbb96c2678))
* **runner:** aplicar las env vars guardadas desde Configuración ([00e6f08](https://github.com/julianjab/ia-flow/commit/00e6f0885192d4fbb208bc718282389f3cba0ac6))
* **runner:** chequear "al menos un proyecto" después del merge, no en el schema ([31d7d63](https://github.com/julianjab/ia-flow/commit/31d7d630d883634245fedfa581dc4ba30ffd9b78))
* **runner:** el guard no cubria /api/webhooks/status ([835450d](https://github.com/julianjab/ia-flow/commit/835450dbf0fa33f94062e7bb879aa88b46588342))
* **runner:** que `remoteProviders` exista en el schema, no sólo en el flavor ([836c12d](https://github.com/julianjab/ia-flow/commit/836c12de4810e5208cb540217e2473c7c50541ec))
* **runner:** que el deploy siga siendo visible desde apps/web ([49d3d35](https://github.com/julianjab/ia-flow/commit/49d3d356e53573fa8bbca75fd82567dd49b7253a))
* **runner:** que un YAML inválido diga en qué archivo está ([1b15a52](https://github.com/julianjab/ia-flow/commit/1b15a52a8f495e5de608f0509ecd1c1da9ae2f72))
* **runner:** sacar los COPY de prompts de migraciones que ya no existen ([4431c03](https://github.com/julianjab/ia-flow/commit/4431c03494487d2bb32fd827cc38eb7af88e370a))
* **scripts:** tres escrituras destructivas del importador de configs runner ([bd948bb](https://github.com/julianjab/ia-flow/commit/bd948bbde737bcce41e48c8e2c06d298f43932e0))
* **server-logs:** que la ventana del visor cruce la rotación ([b91e272](https://github.com/julianjab/ia-flow/commit/b91e27290560f7c4d68b9e33d36cd05a5416fa37))
* **server,github-auth:** que cambiar la auth en Settings tome efecto sin reiniciar ([1582027](https://github.com/julianjab/ia-flow/commit/1582027d68e7a08ab502c4514f84a0a6d51d2837))
* **server:** acotar el flush de OTel para que no se coma el grace del apagado ([e9ec4b4](https://github.com/julianjab/ia-flow/commit/e9ec4b497ee88757099d1feb1d591882ea4e3e7c))
* **server:** completar el split de entrypoints — faltaba entry/runner.ts ([4c50dae](https://github.com/julianjab/ia-flow/commit/4c50dae5226cd4159e679a49609c1f141a85db76))
* **server:** dos tests rojos en la base — el diag de OTel y el claim de las env vars de GitHub App ([#95](https://github.com/julianjab/ia-flow/issues/95)) ([451f831](https://github.com/julianjab/ia-flow/commit/451f8317e882f68159962e344eeec5e7ad1f0e27))
* **server:** montar los routers del runner con app.route, y admitir gateways ([6571e44](https://github.com/julianjab/ia-flow/commit/6571e44718f5fae0a3b58e1bee240a92fa646d42))
* **server:** no inventar overrides al re-guardar, y restituir el valor del ambiente al borrar ([a01127f](https://github.com/julianjab/ia-flow/commit/a01127f2dcea1b36d7c48d510778dc129d56300d))
* **server:** no re-registres un remoto borrado a mitad de sonda ([e1c5b84](https://github.com/julianjab/ia-flow/commit/e1c5b8430e17d4e63873d3743dd818c94f172573))
* **server:** persistir `agents.comment` — el destino de los comentarios se perdía en SQLite ([dd03224](https://github.com/julianjab/ia-flow/commit/dd0322451b1cfd733da076bec6820a96d20f29f7))
* **server:** recordar el valor del ambiente aunque coincida con el guardado ([bb9947e](https://github.com/julianjab/ia-flow/commit/bb9947e8e0f70f0662f2f0bbcc5079107bb10349))
* **server:** restaurar la migración de `agents.comment` — es estructura, no seed ([6113b9d](https://github.com/julianjab/ia-flow/commit/6113b9dbd504c53ade692a9278cf076e17ce8721))
* **server:** stream directo a stdout bajo LOG_PLAIN, sin worker de pino ([288bd72](https://github.com/julianjab/ia-flow/commit/288bd721711bbb02f6078515acb67608b08c19b8))
* **server:** vaciar una variable que sólo venía del ambiente no la destruye ([926d87f](https://github.com/julianjab/ia-flow/commit/926d87fc136803afef4395a8b0ed3e7671301d97))
* **server:** validar el valor de un env var de tipo select en el PUT ([d129bfd](https://github.com/julianjab/ia-flow/commit/d129bfdd84b3d40d416accd2ede8e5dc39875024))
* **shared:** que el runner.yaml falle ante un knob mal escrito ([acef659](https://github.com/julianjab/ia-flow/commit/acef659744e37b282d9c4f809f63995acb0c8153))
* **subscriptions-pipeline:** remove duplicate legacy PRD template from refiner ([68c6b0a](https://github.com/julianjab/ia-flow/commit/68c6b0abdf533e34b97dc40e0e01f7025b4b4237))
* **tools:** autenticar el git que corre el agente por bash_run ([990d57c](https://github.com/julianjab/ia-flow/commit/990d57c7dd5088f558deddfb246ec5599b643998))
* **tools:** no dejar que la credencial tumbe bash_run, y cerrar --namespace ([14ef97a](https://github.com/julianjab/ia-flow/commit/14ef97af70353d5d04f3cfdab16644e952b41484))
* **tools:** rechazar --exec-path, que --exec no cubría ([4b97640](https://github.com/julianjab/ia-flow/commit/4b97640b5b14985bcb1ac01d0885d3cc18d3a2aa))
* **tools:** reconocer git por basename y documentar el alcance real del guard ([42d877e](https://github.com/julianjab/ia-flow/commit/42d877e757d2ae6764424d48e3217fa44fec45d1))
* **tools:** scopear el header de git por URL y cerrar los escapes del guard ([6ba823d](https://github.com/julianjab/ia-flow/commit/6ba823dabd0362fcccc0aaad043bb0d52cde51c0))
* **tools:** un cierre congelado sólo comenta — no liquida al run vigente ([31f4529](https://github.com/julianjab/ia-flow/commit/31f452952d869302b820ffef39fbaac3bf3f8b74))
* **web:** el getter global de storage de Node ≥22 pisa el de happy-dom ([#89](https://github.com/julianjab/ia-flow/issues/89)) ([7bd6507](https://github.com/julianjab/ia-flow/commit/7bd6507fb7e6867a787fe6a58b442c590b172f26)), closes [#85](https://github.com/julianjab/ia-flow/issues/85)
* **web:** el menú de labels vacío decía el motivo equivocado ([7f58706](https://github.com/julianjab/ia-flow/commit/7f587062f2c9c5dc3ff0aebe18d55538d01d0bc6))
* **web:** el poll de la consola ya no borra lo que estás escribiendo ([c6c8d89](https://github.com/julianjab/ia-flow/commit/c6c8d8953191baa01efec900b6c7463c74b81cec))
* **web:** el tab Provider reventaba al montar por un TDZ ([da78ac4](https://github.com/julianjab/ia-flow/commit/da78ac44f993fbdf68146655e023e6918c4e3e9c))
* **web:** keep executions table header aligned with rows that have a stop button ([d761ac8](https://github.com/julianjab/ia-flow/commit/d761ac8d33d3384d6385ca900cb56a02d70970db))
* **web:** leer el pill de debug con foreground oscuro en los logs del server ([0767f20](https://github.com/julianjab/ia-flow/commit/0767f20b7922624843463cb4adb0cf97f24de106))
* **web:** link a github-issues project to its issues from the Overview tab ([2fc5aa4](https://github.com/julianjab/ia-flow/commit/2fc5aa4a31faab5a6c932c72357ad8d88a5c191c))
* **web:** link the project header to a github-issues source too ([0cbf23b](https://github.com/julianjab/ia-flow/commit/0cbf23b329cebce725de72d611ced21131abd5ea))
* **web:** no confirmar copiados falsos ni resolver el canal por tecla ([4b0f97c](https://github.com/julianjab/ia-flow/commit/4b0f97c4faef6f24b21b0f15178df96f406d42f2))
* **web:** no escondas un campo/valor que no está en el catálogo del proyecto ([8037b93](https://github.com/julianjab/ia-flow/commit/8037b9362581cc5b5296ffee96a21d8dac383a22))
* **web:** no persistir en la BD las env vars que vienen del entorno ([c226cb6](https://github.com/julianjab/ia-flow/commit/c226cb6a2061c3c67099b8ffb0b443e6e0fb9d22))
* **web:** registrar el form y el label del kind 'github-projects' ([72baec0](https://github.com/julianjab/ia-flow/commit/72baec000e2887f1d5a533b5715b11e1dd48378b))
* **web:** restituir localStorage en la suite de tests bajo Node ≥ 22 ([#91](https://github.com/julianjab/ia-flow/issues/91)) ([32356a5](https://github.com/julianjab/ia-flow/commit/32356a560f0df277499c512032e84fe1996e9025))
* **web:** stop the "add candidate" checkboxes from stretching full-height ([47448cf](https://github.com/julianjab/ia-flow/commit/47448cf80afa42b51922560d5a32499659cb2abe))
* **web:** un server sin monitor de salud dejaba "Providers remotos" colgado ([886e582](https://github.com/julianjab/ia-flow/commit/886e582e2cc34090bb9f950c7735ba5b20def869))
* **web:** un solo colapsable "Review en Slack" arriba de tareas ([9fce081](https://github.com/julianjab/ia-flow/commit/9fce08101bbba9165df5fe4cc720fbe62482fd96))
* **workspace:** canonizar el último segmento con basename, no por índices ([b44c6b9](https://github.com/julianjab/ia-flow/commit/b44c6b95b4bef79dc2391f70c86825c0fb05a377))
* **workspace:** comparar paths de worktree sin que los symlinks los separen ([4123836](https://github.com/julianjab/ia-flow/commit/41238365cef90739f561d42467e176ff48b8bbf0))
* **workspace:** ignora el path de repo que este disco no tiene ([d92a7ea](https://github.com/julianjab/ia-flow/commit/d92a7eaeba8eac908b5246fc8040751c3fdc88bd))
* **workspace:** no borrar el worktree que otro run vivo está usando ([6a18f55](https://github.com/julianjab/ia-flow/commit/6a18f55d3b60d850019ac9183c3637492ae28221))
* **workspace:** un roster multi-repo ya no mata el dispatch de toda task ([a88f560](https://github.com/julianjab/ia-flow/commit/a88f5608ad9a41566ab8394641984389e262e313))


### Performance Improvements

* **anthropic:** sacar de info el payload completo de request y response ([1df5835](https://github.com/julianjab/ia-flow/commit/1df58359be5c7a7b0c0fe2fdef6f07a8c2558725))
* **dispatch:** loguear la saturación en el flanco, no por batch ([cac3e38](https://github.com/julianjab/ia-flow/commit/cac3e389bf2b610bbb688c062321226db7e71ecd))
* **execution-log:** avisar del forward caído una vez, no una por request ([4273c7c](https://github.com/julianjab/ia-flow/commit/4273c7ce626e4bd8f84ef03c25c95e7cc14e77d9))
* **github:** bajar a debug el log por request, salvo fallo o piso de cuota ([2f72e43](https://github.com/julianjab/ia-flow/commit/2f72e43d63015f4951e4a7548d747c22de96ea61))
* **logs:** bajar a debug tres eventos que no marcan nada ([b2d95ee](https://github.com/julianjab/ia-flow/commit/b2d95ee06f41c027062b7c3e7d62a624b42943a2))


### Miscellaneous Chores

* arrancar el versionado en 0.1.0 ([6ea5443](https://github.com/julianjab/ia-flow/commit/6ea5443161ccfd1672cd7289e0f85b646ccd6ae1))
