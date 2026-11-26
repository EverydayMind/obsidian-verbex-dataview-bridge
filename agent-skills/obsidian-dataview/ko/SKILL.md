---
name: Obsidian Dataview 사용법
description: Dataview 쿼리(DQL) 작성을 돕고, Verbex Dataview Bridge로 읽기 전용 조회를 실행해 노트 데이터를 확인합니다.
trigger_keywords: [dataview, dql, 데이터뷰, 데이터뷰 쿼리, 인라인 필드]
applies_to: [markdown]
preferred-tools:
  - plg__verbex-dataview-bridge__query
  - plg__verbex-dataview-bridge__render_note_blocks
required-plugins: [verbex-dataview-bridge, dataview]
---

사용자가 Dataview 쿼리, DQL(Dataview Query Language), Dataview로 노트 데이터를 조회하는 방법을 물을 때 이 스킬을 적용하십시오.

## Dataview 개요

Dataview는 Obsidian 볼트의 Markdown 파일을 데이터베이스처럼 조회합니다. SQL과 비슷한 DQL로 프런트매터(YAML), 인라인 필드, 태그, 파일 메타데이터를 읽습니다.

## 실행 방법 (Verbex Dataview Bridge)

읽기 전용 도구 두 개가 DQL을 실제로 실행한다. 노트는 바꾸지 않는다.

- `query`: DQL 한 개를 실행한다. 인자는 `query`(DQL 문장, 8,000자 이하, 코드 펜스 금지)와 선택 인자 `origin`(쿼리의 `this`가 가리킬 Markdown 노트의 볼트 경로)이다.
- `render_note_blocks`: Markdown 노트 경로를 받아 그 노트의 `dataview` 펜스 블록(최대 20개)을 찾고, 그 노트를 `this`로 삼아 하나씩 실행해 블록별 시작 줄·DQL·결과를 돌려준다.

사실대로 말할 것:

- DQL만 실행한다. `dataviewjs` 블록과 인라인 쿼리(`` `= ...` ``, `` `$= ...` ``)는 실행하지 않으며 `render_note_blocks`는 이를 "실행하지 않음"으로 나열한다. DataviewJS 결과를 낸 것처럼 말하지 않는다.
- Dataview가 꺼져 있으면 도구가 오류로 답한다. 사용자에게 설정의 커뮤니티 플러그인에서 Dataview를 켜도록 안내한다. 색인이 준비되지 않았다는 오류면 잠시 뒤 다시 시도한다.
- 결과는 볼트의 Dataview 색인에서 나온다. 결과가 보여 주는 것만 전하고, 글이 잘렸거나 행이 잘렸으면 그렇게 말한다.

## 답의 출처 노트(비공개 보호)

결과의 모든 행은 출처 노트와 묶인다. 출처 노트 중 하나라도 AI 비공개이면 행 하나가 아니라 결과 전체를 Verbex가 거절한다.

- `WITHOUT ID`를 써도 된다. 출처 노트는 그대로 추적한다.
- `GROUP BY` 쿼리는 그룹 키가 노트를 가리키지 않으므로 `FROM`이 고르는 모든 노트를 읽은 것으로 본다. 256개를 넘게 읽거나 `FROM` 범위를 알 수 없으면 거절된다. `FROM`을 폴더·태그·링크로 좁혀 다시 시도한다.
- 결과는 출처 노트 256개에서 잘린다(행은 순서대로 남기고 나머지는 버리며, 본문이 돌려준 행 수를 밝힌다).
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
WHERE 상태 = "완료"
WHERE 마감일 <= date(today)
WHERE contains(tags, "중요")
WHERE file.name != "index"
WHERE !done                  // false 또는 없음
WHERE 진행률 > 50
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
SORT 마감일 ASC
SORT file.mtime DESC          // 최근 수정 순
SORT 우선순위 DESC, 마감일 ASC   // 여러 정렬 키
```

## 예시

```dataview
TABLE 상태, 마감일, 담당자
FROM "Projects"
WHERE 상태 != "완료"
SORT 마감일 ASC
LIMIT 20
```

```dataview
TABLE 상태 AS "상태", (date(today) - 마감일).days AS "남은 일수"
FROM #project
WHERE 마감일 >= date(today) - dur(7 days)
SORT 마감일 ASC
```

```dataview
LIST 상태
FROM "Projects"
WHERE contains(tags, "긴급")
```

```dataview
TASK
FROM "Projects"
WHERE !completed
```

```dataview
CALENDAR 마감일
FROM "Projects"
WHERE 마감일 != null
```

## 인라인 필드

Markdown 본문 어디에서나 `키:: 값` 형태로 선언한다.

```markdown
상태:: 진행 중
마감일:: 2026-06-30
담당자:: 홍길동
```

## 쿼리 작성 지침

- **FROM 범위를 좁게**: 볼트 전체 조회는 큰 볼트에서 느리고, `GROUP BY`와 함께 쓰면 256개 초과 시 거절된다. 폴더나 태그로 좁힌다.
- 결과가 많을 수 있으면 `LIMIT`를 쓴다.
- **null 방어**: 속성이 없는 노트가 오류를 내면 `default(field, value)`로 막는다.
- **묶음 결과**: 노트의 필드로 `GROUP BY`하고 `FROM`은 좁게 둔다.

## 응답 형식

사용자에게 남겨 둘 쿼리를 줄 때는 `<verbex_block>` 태그로 감싸고 위에 한 줄 설명을 단다. 기존 파일에 넣을 때는 `filename` 속성을 지정한다.

<verbex_block filename="path/file.md" language="markdown">
> 마감일 오름차순으로 미완료 프로젝트를 보여 줍니다.

```dataview
TABLE 상태, 마감일, 담당자
FROM "Projects"
WHERE 상태 != "완료"
SORT 마감일 ASC
```
</verbex_block>

제안한 쿼리, 사용자가 승인한 파일 변경, `query`·`render_note_blocks`가 실제로 돌려준 결과를 구분해서 말한다. 오류·거절·절단을 숨기지 않는다.
