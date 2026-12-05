# 받은 자료를 로컬 JSON으로 변환하기

`fdethon-setup`에서 Python 3.10 이상으로 실행합니다. 입력 파일을 명시하면 해당 파일만 읽습니다. 결과는 지정한 경로에 UTF-8 JSON으로 쓰며, 같은 이름의 기존 결과는 모든 입력을 읽은 후 교체합니다. 터미널에는 처리한 문서 수가 표시됩니다.

```powershell
python tools/parse_docs.py practice-data/sales_daily.csv practice-data/handle-input-sample.json private/kit/data-dictionary.md -o private/parsed.json
```

원본 파일명은 `documents[].source`에서, 문서 순서대로 읽은 내용은 `documents[].blocks`에서 찾습니다. 원본 위치를 나타내는 줄·행·페이지 번호는 1부터 셉니다.

| 원본 | 결과에서 확인할 수 있는 내용 |
| --- | --- |
| CSV, TSV | 첫 행을 포함한 필드 문자열, 원본 행 번호와 시작·끝 줄. 따옴표 안의 쉼표와 줄바꿈, 선행 0을 보존합니다. |
| XLSX | 시트 이름과 행 번호, 값이 있는 셀의 주소·종류·값. 수식은 식으로, 날짜와 시간은 ISO 형식으로 담습니다. |
| Markdown | `#` 제목의 수준·이름, 문단, 코드 블록, 파이프 표의 행과 셀, 원문과 줄 범위. |
| TXT | 빈 줄로 구분한 문단과 줄 범위. |
| JSON | 원본 객체·배열·스칼라를 `value`에 담습니다. `pointer`의 빈 문자열은 원본 문서의 루트입니다. |
| DOCX | 본문 순서와 문단 스타일, 표의 행·셀과 셀 안의 문단 및 표. `position`은 부모 요소 안에서의 위치입니다. |
| PDF | 페이지마다 페이지 번호와 내장 텍스트. 스캔 페이지만 있는 경우 `--ocr`로 글자를 인식할 수 있습니다. 표의 열과 병합 구조는 PDF 추출 과정에서 사라질 수 있습니다. |
| PPTX | 슬라이드 번호와 제목, 도형 ID·이름, 텍스트 상자의 문단·들여쓰기 수준, 표의 행과 셀. 차트·그림은 도형 종류만 기록합니다. |
| SVG | XML에 들어 있는 제목, 설명, 텍스트 레이블과 요소 번호·좌표. |
| JPG, JPEG, PNG | 이미지 형식과 가로·세로 픽셀 수. `--ocr`를 쓰면 출력 블록에 인식된 문자도 담습니다. |

CSV·TSV·TXT·Markdown·JSON은 UTF-8을 먼저 시도하고 CP949를 이어서 확인합니다. BOM이 있는 UTF-16·UTF-32도 인식합니다. 다른 인코딩을 아는 경우 `--encoding utf-16-le`처럼 지정합니다. 여러 파일에 이 옵션을 쓰면 모든 텍스트 입력에 적용됩니다.

XLSX는 `openpyxl`, PDF는 `pypdf`, PPTX는 `python-pptx`, 래스터 이미지는 `Pillow`를 사용합니다. 필요한 패키지가 없으면 해당 형식을 쓸 Python 환경에서 설치합니다.

```powershell
python -m pip install openpyxl pypdf python-pptx Pillow
```

## 한글 캡처와 스캔 PDF

Windows의 한국어 OCR 언어 기능과 Windows PowerShell을 사용하는 옵션입니다. 스캔 PDF의 페이지 렌더링에는 `PyMuPDF`도 필요합니다. 인식할 이미지는 메모리에서 로컬 엔진으로 전달합니다.

```powershell
python tools/parse_docs.py private/capture.jpg private/scan.pdf --ocr -o private/recognized.json
```

`text_extraction` 값이 `embedded`인 페이지는 PDF에 내장된 텍스트를, `ocr`인 이미지와 페이지는 한국어 OCR 결과를 담습니다. PDF는 내장 텍스트가 비어 있는 페이지만 인식합니다. 일부 텍스트와 이미지가 혼합된 페이지, 흐릿한 숫자, 표의 열 배치는 파일명과 페이지 번호를 기준으로 원본을 확인하세요.

원본과 변환 결과에는 같은 회사 자료가 들어갑니다. 로컬 보관 폴더에서 사용하고 주최 측 안내에 따라 행사 종료 후 함께 삭제하세요.
