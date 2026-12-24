---
name: Obsidian Dataview 사용법
description: Dataview 쿼리(DQL) 작성을 돕고, Verbex Dataview Bridge로 읽기 전용 조회를 실행해 노트 데이터를 확인합니다.
trigger_keywords: [dataview, dql, 데이터뷰, 데이터뷰 쿼리, 인라인 필드]
applies_to: [markdown]
preferred-tools:
  - plg__verbex-dataview-bridge__fields
  - plg__verbex-dataview-bridge__query
  - plg__verbex-dataview-bridge__render_note_blocks
required-plugins: [verbex-dataview-bridge, dataview]
---

사용자가 Dataview 쿼리, DQL(Dataview Query Language), Dataview로 노트 데이터를 조회하는 방법을 물을 때 이 스킬을 적용하십시오.

## Dataview 개요

Dataview는 Obsidian 볼트의 Markdown 파일을 데이터베이스처럼 조회합니다. SQL과 비슷한 DQL로 프런트매터(YAML), 인라인 필드, 태그, 파일 메타데이터를 읽습니다.

## 실행 방법 (Verbex Dataview Bridge)

읽기 전용 도구 세 개가 색인을 확인하고 DQL을 실행한다. 노트는 바꾸지 않는다.

- `fields`: 필드 이름·종류·흔한 값을 모를 때 조회한다. 선택 인자 `from`과 `origin`으로 범위를 지정한다.

- `query`: DQL 한 개를 실행한다. 인자는 `query`(DQL 문장, 8,000자 이하, 코드 펜스 금지)와 선택 인자 `origin`(쿼리의 `this`가 가리킬 Markdown 노트의 볼트 경로)이다.
- `render_note_blocks`: Markdown 노트 경로를 받아 그 노트의 `dataview` 펜스 블록(최대 20개)을 찾고, 그 노트를 `this`로 삼아 하나씩 실행해 블록별 시작 줄·DQL·결과를 돌려준다.

## Workflow

1. 필드 이름이나 값이 확실하지 않으면 `fields`를 호출한다.
   사용자의 표현에 해당하는 값을 `fields` 목록에서 찾는다 (예: 진행 중을 뜻하는 목록의 값이 "in progress"). 그 값에 `=`로 필터링하고, 사용자가 특정 값만 제외한 전부를 요청하지 않았다면 `!=`로 한 값을 제외하지 않는다.
2. `query`로 실행하고 `this`를 쓰면 `origin`을 지정한다.
3. 노트에 넣기 전에 그 노트를 `origin`으로 실행해 결과를 확인한다.
4. 넣은 뒤 `render_note_blocks`로 다시 확인한다.
5. 노트가 지금 보여 주는 것을 물으면 `render_note_blocks`를 쓴다. 파일 읽기는 쿼리 글만 보여 준다.
6. 실행해 본 쿼리만 확인했다고 말하고 DQL을 DataviewJS라고 부르지 않는다.

## Pitfalls

- `count(...)` → `length(rows)`.
- `sum(1)` → `length(rows)`.
- 할 일을 사람별로 묶기: 할 일에 `owner` 필드가 없고 이름이 글 속 링크로만 있으면 `GROUP BY owner`는 모두 빈 묶음 하나가 된다 → 할 일마다 링크가 담당자 하나뿐이면 `GROUP BY outlinks[0] AS "담당"`. 링크가 여럿이면 첫 링크가 담당자가 아닐 수 있다.
- GROUP BY 뒤 `sum(amount)` → `sum(rows.amount)`.
- `SORT Count DESC` (AS 별칭) → `SORT length(rows) DESC`.
- `SORT "Count"` → 식으로 정렬한다.
- `WITHOUT ID length(rows) … GROUP BY status` → `WITHOUT ID key AS "Status", length(rows) … GROUP BY status`.
- `contains(attendees, "Jane")` → `contains(attendees, [[Jane]])`.
- 노트 날짜로 할 일 마감 거르기 → `TASK … WHERE due < date(2026-10-01)`.
- `status = "in progress"` 값 짐작 → `fields`로 실제 값을 확인한다.
- `FROM Projects` → `FROM "Projects"`.
- 볼트 전체를 폴더별로 세기 → 각 결과의 원본 노트는 Verbex가 한 턴에 읽는 노트에 포함되므로 사용자가 요청한 폴더로 범위를 제한한다.

사실대로 말할 것:

- DQL만 실행한다. `dataviewjs` 블록과 인라인 쿼리(`` `= ...` ``, `` `$= ...` ``)는 실행하지 않으며 `render_note_blocks`는 이를 "실행하지 않음"으로 나열한다. DataviewJS 결과를 낸 것처럼 말하지 않는다.
- Dataview가 꺼져 있으면 도구가 오류로 답한다. 사용자에게 설정의 커뮤니티 플러그인에서 Dataview를 켜도록 안내한다. 색인이 준비되지 않았다는 오류면 잠시 뒤 다시 시도한다.
- 결과는 볼트의 Dataview 색인에서 나온다. 결과가 보여 주는 것만 전하고, 글이 잘렸거나 행이 잘렸으면 그렇게 말한다.

## 답의 출처 노트(비공개 보호)

결과의 모든 행은 출처 노트와 묶인다. 출처 노트 중 하나라도 AI 비공개이면 행 하나가 아니라 결과 전체를 Verbex가 거절한다.

- `WITHOUT ID`를 써도 된다. 출처 노트는 그대로 추적한다.
- 묶은 `TABLE`·`LIST`는 `FROM`이 고른 모든 노트를 읽고, 묶은 `TASK`는 항목 경로를 쓴다. TABLE·LIST는 150개 초과 또는 범위를 알 수 없으면 거절된다.
- 결과는 출처 노트 150개에서 잘린다. 출처 노트는 Verbex의 한 턴 읽기 한도에 들어가므로 FROM을 좁히고 LIMIT을 쓴다.
- 다른 노트에서 가져온 값(예: `author`가 다른 노트를 가리킬 때의 `author.name`)은 추적하지 않는다. 비공개가 중요하면 조회 대상 노트 자신의 필드를 쓰는 편이 안전하다.

## 쿼리 유형

```
TABLE | LIST | TASK | CALENDAR
FROM 소스
WHERE 조건
SORT 정렬
LIMIT 개수
```

| 형식 | 용도 |
|------|------|
| `TABLE` | 열과 행이 있는 표 |
| `LIST` | 글머리 목록 |
| `TASK` | 체크박스 작업 목록 |
| `CALENDAR` | 날짜별 노트(날짜와 노트 링크 목록으로 표시) |

## FROM (소스 지정)

| 문법 | 설명 | 예시 |
|------|------|------|
| `"폴더명"` | 특정 폴더 | `FROM "Projects"` |
| `#태그` | 특정 태그 | `FROM #project` |
| `[[파일명]]` | 그 파일을 링크한 파일 | `FROM [[Home]]` |
| `outgoing([[파일명]])` | 그 파일이 링크한 파일 | |
| `-"폴더"` | 제외 | `FROM "" AND -"Archive"` |
| `""` | 볼트 전체 | |

`FROM`이 없으면 볼트 전체가 대상이다.

## WHERE (필터 조건)

```
WHERE status = "done"
WHERE due <= date(today)
WHERE contains(tags, "important")
WHERE file.name != "index"
WHERE !done                  // false 또는 없음
WHERE progress > 50
```

### 자주 쓰는 함수

| 함수 | 설명 |
|------|------|
| `contains(field, value)` | 값 포함 여부 |
| `length(list)` | 목록 길이 |
| `date(today)` | 오늘 날짜 |
| `date(now)` | 현재 날짜와 시간 |
| `dur(7 days)` | 기간 리터럴 |
| `dateformat(date, "yyyy-MM-dd")` | 날짜 서식 |
| `choice(cond, a, b)` | 조건 분기 |
| `default(field, "기본값")` | null 대체 |
| `round(num, decimals)` | 반올림 |
| `join(list, ", ")` | 목록을 문자열로 |

## SORT (정렬)

```
SORT due ASC
SORT file.mtime DESC          // 최근 수정 순
SORT priority DESC, due ASC   // 여러 정렬 키
```

## 예시

```dataview
TABLE status, due, owner
FROM "Projects"
WHERE status != "done"
SORT due ASC
LIMIT 20
```

```dataview
TABLE status AS "Status", (date(today) - due).days AS "Days left"
FROM #project
WHERE due >= date(today) - dur(7 days)
SORT due ASC
```

```dataview
LIST status
FROM "Projects"
WHERE contains(tags, "urgent")
```

```dataview
TASK
FROM "Projects"
WHERE !completed
```

```dataview
CALENDAR due
FROM "Projects"
WHERE due != null
```

## 인라인 필드

Markdown 본문 어디에서나 `키:: 값` 형태로 선언한다.

```markdown
status:: in progress
due:: 2026-06-30
owner:: Jane Doe
```

## 쿼리 작성 지침

- **FROM 범위를 좁게**: 볼트 전체 조회는 큰 볼트에서 느리고, `GROUP BY`와 함께 쓰면 150개 초과 시 거절된다. 폴더나 태그로 좁힌다.
- 결과가 많을 수 있으면 `LIMIT`를 쓴다.
- **null 방어**: 속성이 없는 노트가 오류를 내면 `default(field, value)`로 막는다.
- **묶음 결과**: 노트의 필드로 `GROUP BY`하고 `FROM`은 좁게 둔다.

대상 노트를 origin으로 지정해 시험할 예:

```
LIST FROM "Projects" WHERE contains(attendees, this.file.link) SORT date DESC
TASK FROM "Daily" WHERE !completed AND due < this.file.day
TABLE status, owner FROM "Projects" WHERE contains(this.related, file.link)
TABLE WITHOUT ID key AS "Status", length(rows) AS "Count" FROM "Projects" GROUP BY status SORT length(rows) DESC
```

## 응답 형식

노트를 만들거나 고쳐 달라는 요청이면 쿼리를 파일 도구로 그 노트에 저장하고, 답에 같은 블록을 다시 싣지 않는다. 현재 노트에 넣을 쿼리를 대화에서 보여 주기만 할 때 `<verbex_block filename="…" language="markdown">`을 쓴다. 채팅이 현재 노트로 그 자리에서 실행한다.

<verbex_block filename="path/file.md" language="markdown">
> 마감일 오름차순으로 미완료 프로젝트를 보여 줍니다.

```dataview
TABLE status, due, owner
FROM "Projects"
WHERE status != "done"
SORT due ASC
```
</verbex_block>

다른 노트용 쿼리(`this`를 쓰는 템플릿 포함)는 `dataview` 블록 전체를 백틱 네 개의 `text` 펜스 안에 넣고 시험한 노트와 결과를 함께 적는다.

제안한 쿼리, 사용자가 승인한 파일 변경, `query`·`render_note_blocks`가 실제로 돌려준 결과를 구분해서 말한다. 오류·거절·절단을 숨기지 않는다.
