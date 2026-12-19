---
type: Questionnaire
title: Korean glossary questionnaire
description: Konjugate's core terms for a Korean-speaking engineer to choose their Korean words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in Korean, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, korean]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Korean glossary questionnaire

**한국어 안내:** Konjugate는 동적 시스템을 모델링하고 시뮬레이션하는 프로그램입니다. 한국어로 번역하기 전에 77개의 전문 용어에 어떤 한국어 단어를 쓸지 먼저 정하려고 합니다. 각 용어마다 뜻, 앱에서 나타나는 곳, 두세 가지 번역 후보와 그 근거(비슷한 엔지니어링 소프트웨어, 표준, 교재에서 쓰는 말), 그리고 저희의 추천을 적어 두었습니다. **Your choice** 칸에는 엔지니어로서 자연스럽다고 생각하는 단어를 적어 주십시오. 후보에 없는 단어여도 괜찮습니다. **Note** 칸에는 도움이 될 만한 내용을 자유롭게 적어 주십시오. 추천이 마음에 드시면 “ok”라고만 적으셔도 충분합니다.

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every Korean text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a Korean speaker looks over the app afterwards.

Conventions already chosen, which you may question too: the formal 합니다 style in sentences (“저장했습니다”, “확인하십시오”) and plain nouns on buttons and labels (“실행”, “저장”); loan words spelled as the National Institute of Korean Language's loanword rules give them (라이선스, 메시지), and spaced as Korean software usually spaces them (시뮬레이션 설정); Korean double quotation marks (“…”, ‘…’ inside); English kept for names of standards and file types (FMU, FMI, CSV). One choice runs through the whole list: whether *parameter* is 파라미터, as MathWorks' Korean documentation writes it, or 매개변수, as Korean mathematics does; please say under **Note** on *parameter*, and we will apply it throughout.

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [MW] | MathWorks' Korean documentation: configuring a simulation (솔버, 가변 스텝 솔버, 고정 스텝, 스텝 크기, 상대 허용오차, 절대 허용오차, 구성 파라미터) ([kr.mathworks.com](https://kr.mathworks.com/help/simulink/configure-simulation.html)), connecting subsystems (서브시스템, 입력 포트, 출력 포트) ([kr.mathworks.com](https://kr.mathworks.com/help/simulink/ug/connect-subsystems.html)), *파라미터 및 상태 추정하기* ([kr.mathworks.com](https://kr.mathworks.com/help/sldo/estimate-parameters-and-states.html)). MathWorks' site refuses automated reading, so its wording was taken from search-engine excerpts of these pages; please correct it from your own MATLAB if it differs. |
| [NI] | NI LabVIEW documentation in Korean: block diagram objects (컨트롤 터미널, 인디케이터 터미널) ([ni.com](https://www.ni.com/docs/ko-KR/bundle/labview/page/block-diagram-objects.html)), calling a library function (“라이브러리 함수 호출 노드”) ([ni.com](https://www.ni.com/docs/ko-KR/bundle/labview/page/glang/call_library_function.html)), *다이나믹 디스패치 터미널 생성하기* (커넥터 팬) ([ni.com](https://www.ni.com/docs/ko-KR/bundle/labview/page/creating-dynamic-dispatch-terminals.html)). |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept as they are in other languages' tools, for example OpenModelica's (there is no Korean OpenModelica translation). |
| [CT] | Control engineering course notes: 서울대학교, *Linear Dynamic Systems and Control* (상태공간 방정식, 상태천이행렬) ([PDF](https://core.ac.uk/download/300138205.pdf)); slides after Kuo, *Automatic Control Systems*, chapter 8 (초기 상태, 상태 방정식) ([PDF](https://jonghank.github.io/ee363/Kuo10e_08v01.pdf)). |
| [NA] | 박종선 (jspark), *수치해석* lecture notes, appendix *Stiff Problem* ([gitlab.io](https://jspark_aadl.gitlab.io/numerical-analysis-lecture/contents/Appendix_3_StiffProblem.html)), which writes “Stiff System” in English inside Korean text. |
| [DT] | TTA 정보통신용어사전, “디지털 트윈, digital twin” ([tta.or.kr](http://terms.tta.or.kr/dictionary/dictionaryView.do?word_seq=099931-7)), as quoted by ETRI's *전자통신동향분석* ([PDF](https://ettrends.etri.re.kr/ettrends/188/0905188011/36-1_99-108.pdf)). |
| [HV] | Dell's Korean knowledge base on Hyper-V, “복구 체크포인트” ([dell.com](https://www.dell.com/support/kbdoc/en-au/000134299/hyper-v-live-migration-between-hosts-my-fail-as-a-result-of-recovery-checkpoints?lang=ko)). |

OpenModelica has no Korean translation. Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL and Ansys were looked for too, but their Korean wording could not be checked from public pages, so they are not cited. If you use one of them in Korean, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **노드**: LabVIEW's word for the objects of its block diagram (“라이브러리 함수 호출 노드” [NI]); also graph theory's word. · **블록**: Simulink's word (general usage). · **요소**: general usage for a part of a model.
- **Recommended:** 노드
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **관계**: the plain translation, general usage. · **연결**: the usual word for a line joining two blocks (general usage), but there it carries no equation of its own. · **결합**: general usage for two parts acting on each other.
- **Recommended:** 관계 (연결 would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **관계 그룹** (follows the word for relationship). · **관계 묶음**.
- **Recommended:** 관계 그룹
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **상태**: control engineering's 상태공간, 상태 방정식 [CT]; [MW] (“파라미터 및 상태 추정하기”). · **상태 변수**: textbooks (general usage). · **상태량**: general usage in thermodynamics.
- **Recommended:** 상태 (상태 변수 where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **변화율**: general usage, says what it is. · **레이트** (keep the English sound, as a name of a kind). · **도함수**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** 변화율
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **갱신**: general usage. · **업데이트**: the loan word, common in Korean software. · **대입**: says what happens, less common.
- **Recommended:** 갱신
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **스텝 내에서 수렴**: numerics' word for iterating until agreement (general usage). · **스텝 내 반복 계산**. · **정착**: control engineering's 정착 시간 is about coming to rest over time, not within a step.
- **Recommended:** 수렴 (“스텝 내에서 수렴시키기”; “수렴하지 않았습니다”)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **스텝당 한 번** · **스텝마다 한 번**
- **Recommended:** 스텝당 한 번
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **소스항**: general usage in Korean CFD and heat transfer. · **생성항**: general usage in transport phenomena. · **열원항**: heat only (general usage).
- **Recommended:** 소스항
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **파라미터**: [MW] (“구성 파라미터”, “파라미터 및 상태 추정하기”). · **매개변수**: Korean mathematics' and many textbooks' word (general usage).
- **Recommended:** 파라미터 (see the note in the conventions above)
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **공유 파라미터** · **전역 파라미터**: the usual word in simulation tools for a project-wide value (general usage). · **프로젝트 파라미터**.
- **Recommended:** 공유 파라미터 (전역 suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **라이브 파라미터** · **실시간 파라미터** · **실행 중 조정 파라미터**
- **Recommended:** 라이브 파라미터
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **시계열**: general usage for values over time. · **스케줄**: the loan word, but suggests appointments. · **시간 프로파일**: general usage in process engineering.
- **Recommended:** 시계열
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **데이터 점**: general usage for a given point between which one interpolates. · **샘플**: signal processing's word (Simulink's 샘플 시간 [MW]). · **표본**: statistics' word, a different sense.
- **Recommended:** 데이터 점 for schedules; 측정값 for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **방정식**: general mathematical usage. · **수식**: general usage, looser and shorter. · **식**.
- **Recommended:** 방정식 (수식 if the tab needs to be short)
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **기호** · **양의 기호**: the standards' wording for a quantity's letter (general usage). · **심볼**.
- **Recommended:** 기호
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **단위**: general usage.
- **Recommended:** 단위
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **초기값**: the spelling of engineering texts and software (general usage). · **초깃값**: the standard orthography's spelling (with 사이시옷), less seen in engineering. · **초기 상태**: [CT], but for the whole system's state.
- **Recommended:** 초기값
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **도함수**: mathematics' word for the function (general usage). · **미분**: general usage, also for the value. · **미분값**.
- **Recommended:** 도함수
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **컴포넌트**: general usage in Korean engineering software. · **구성 요소** · **부품**
- **Recommended:** 컴포넌트
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **컴포넌트 라이브러리** · **부품 라이브러리**
- **Recommended:** 컴포넌트 라이브러리
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **서브시스템**: Simulink's word [MW]. · **하위 시스템**: the plain Korean, general usage.
- **Recommended:** 서브시스템
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **포트**: Simulink's “입력 포트”, “출력 포트” [MW]. · **터미널**: LabVIEW's word [NI]. · **커넥터**: Modelica's `connector`, a stricter idea (general usage).
- **Recommended:** 포트
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **노출**: the word the app uses today ("파라미터 노출"), general usage. · **공개**: general usage, suggests sharing beyond the model. · **외부로 내보내기**: general usage, plainer.
- **Recommended:** 노출
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **해체**: the word the app uses today ("서브시스템 해체"), general usage. · **해제**: what the assistant’s messages first used; also means "unlock" or "cancel". · **그룹 해제**: general usage in drawing programs for ungrouping.
- **Recommended:** 해체
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **입력 / 출력**: [MW].
- **Recommended:** 입력 / 출력
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **신호**: general usage in Simulink and control engineering. · **시그널**.
- **Recommended:** 신호
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **캔버스**: general usage in drawing and modelling software. · **작업 영역** · **모델 창**
- **Recommended:** 캔버스
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **카드** (literal) · **편집 패널** · **속성 패널**: many tools show an element's settings under “속성” (general usage).
- **Recommended:** 카드, if it reads naturally to you; otherwise 편집 패널
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **프로젝트**: general usage.
- **Recommended:** 프로젝트
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **템플릿**: general usage. · **서식**: office software's word, less fitting here.
- **Recommended:** 템플릿
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **예제**: general usage in Korean software documentation. · **예시** · **샘플 모델**
- **Recommended:** 예제
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **실행 / 실행하다**: general usage for a button. · **시뮬레이션**: the natural noun in simulation tools (general usage). · **계산**.
- **Recommended:** 시뮬레이션 (noun); button “실행”
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **시뮬레이션 설정** · **구성 파라미터**: Simulink's name for its settings dialog [MW]. · **실행 구성**.
- **Recommended:** 시뮬레이션 설정
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **스텝 / 스텝 크기**: [MW] (“스텝 크기”, “최대 스텝 크기”). · **시간 스텝**: general usage in numerics. · **시간 간격**: general usage for the length.
- **Recommended:** 시간 스텝 for the advance, 스텝 크기 for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **서브스텝** · **하위 스텝** · **세부 스텝**
- **Recommended:** 서브스텝
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **적분 방법**: numerical analysis' word (수치 적분법, general usage). · **솔버**: [MW]. · **방법**.
- **Recommended:** 적분 방법 (방법 in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **적응형**: general usage (적응형 스텝). · **가변 스텝**: Simulink's “가변 스텝 솔버” [MW].
- **Recommended:** 적응형
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **강성**: the usual Korean term in numerical analysis (강성 방정식, general usage). · **Stiff**: kept in English in Korean lecture notes [NA]. · **경직**: some texts' word (general usage).
- **Recommended:** 강성 (“강성(stiff)” at first mention)
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **허용오차**: [MW] (“상대 허용오차”, “절대 허용오차”). · **공차**: manufacturing's word for a dimension's tolerance, a different sense.
- **Recommended:** 허용오차 (절대 허용오차 / 상대 허용오차)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **시작 시간 / 종료 시간** · **시작 시각 / 종료 시각**: more exact for a point in time (general usage).
- **Recommended:** 시작 시간 / 종료 시간
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **시뮬레이션 시간** · **모델 시간**
- **Recommended:** 시뮬레이션 시간
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **체크포인트**: Hyper-V's word in Korean for a saved machine state [HV]. · **스냅샷**: general usage. · **저장 지점**.
- **Recommended:** 체크포인트
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **결과**: general usage.
- **Recommended:** 결과
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **그래프** · **플롯**: general usage in MATLAB users' Korean. · **차트**
- **Recommended:** 그래프
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **이벤트**: general usage.
- **Recommended:** 이벤트
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **선형 보간 / 다음 데이터 점까지 유지** · **영차 유지**: control engineering's zero-order hold (general usage).
- **Recommended:** 선형 보간 / 다음 데이터 점까지 유지
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **검사 / 문제** · **검증 / 이슈**
- **Recommended:** 검사; “모델 유효”; each issue a “문제”
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **시뮬레이션 엔진** · **계산 엔진** · **해석 엔진**
- **Recommended:** 시뮬레이션 엔진
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **파티션** · **분할 영역** · **분할** (for the act)
- **Recommended:** 파티션
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **프로그램**
- **Recommended:** 프로그램
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **공급자**: Microsoft's word for a provider in Windows software (general usage). · **실행 환경** · **프로바이더**
- **Recommended:** 실행 환경 for the idea and the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **컴파일러 / 인터프리터**: general usage.
- **Recommended:** 컴파일러 / 인터프리터; 컴파일하다
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **빌드 / 빌드하다**: general usage. · **컴파일** · **생성**
- **Recommended:** 빌드
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **바이너리** · **이진 파일**
- **Recommended:** 바이너리
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no Korean version [FMI]. · **코시뮬레이션 / 연성 시뮬레이션** for Co-Simulation, general usage in Korean papers.
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **확장 프로그램**: browsers' and editors' word (general usage). · **확장 기능** · **확장**
- **Recommended:** 확장 프로그램
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **애드온** (as Korean software commonly does) · **부가 기능**
- **Recommended:** 애드온
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **플러그인**: general usage.
- **Recommended:** 플러그인
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **패키지**: general usage. · **레지스트리 / 저장소**.
- **Recommended:** 패키지; 레지스트리
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **내보내기 / 가져오기**: the usual words in Korean software menus (general usage). · **익스포트 / 임포트**.
- **Recommended:** 내보내기 / 가져오기
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **암호화된 프로젝트**
- **Recommended:** 암호화된 프로젝트
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **소유자 / 라이선스**: 라이선스 is the standard loanword spelling. · **권리자 / 라이센스**: 라이센스 is common but non-standard.
- **Recommended:** 소유자 / 라이선스
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **디지털 트윈**: the established term [DT], broader than Konjugate's. · **라이브 트윈**: keeps the "live" that sets it apart. · **실시간 트윈**.
- **Recommended:** 라이브 트윈 (with 디지털 트윈 in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **관제실**: general usage for a monitoring room. · **제어실 / 중앙제어실**: plants' word (general usage). · **컨트롤 룸**
- **Recommended:** 관제실
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **측정값** · **계측값** · **측정 데이터**: all general usage.
- **Recommended:** 측정값
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **드리프트** (general usage in measurement) · **편차** · **어긋남**
- **Recommended:** 드리프트
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **데이터 소스** · **시험 장치 / 테스트 리그 / 실험 장치** for rig.
- **Recommended:** 데이터 소스; 시험 장치
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **푸시 서비스** · **수신 서비스**
- **Recommended:** 푸시 서비스
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **파라미터 추정**: Simulink Design Optimization's word for fitting parameters to measured data (“파라미터 및 상태 추정하기” [MW]). · **파라미터 식별**: control engineering's term (시스템 식별, general usage). · **캘리브레이션 / 보정**.
- **Recommended:** 파라미터 추정
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **인과 추론**: general usage. · **인과 발견**: general usage for finding a causal graph from data, which is closer to what this does.
- **Recommended:** 인과 추론
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **컨트롤러 / 할당** · **게임 패드 / 키 설정** · **컨트롤러 / 매핑**
- **Recommended:** 컨트롤러 / 할당
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **모델 어시스턴트** · **AI 도우미** · **모델 도우미**
- **Recommended:** 모델 어시스턴트
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **제공업체 / API 키 / 로그인** · **공급자 / API 키 / 로그인**
- **Recommended:** 제공업체 / API 키 / 로그인
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **제안** · **변경 제안**
- **Recommended:** 제안
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **튜토리얼 / 둘러보기** · **안내 투어** · **실습**
- **Recommended:** 튜토리얼 / 둘러보기
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **시작 창** · **환영 창** · **시작 화면**
- **Recommended:** 시작 창
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **설정**: general usage. · **환경 설정**: the usual word for an application's preferences.
- **Recommended:** 설정
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **진단 로그** · **메시지**
- **Recommended:** 진단 로그
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in Korean, please write it here:

-
