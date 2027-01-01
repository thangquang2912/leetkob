# Kế hoạch nâng UI LeeTKOB

Soạn 01/01/2027, theo code `origin/main` (`d696ed9`, đúng bản tag `pa5` đang chạy). Hình mẫu: [mockup.html](mockup.html) (mở bằng trình duyệt, có nút đổi giữa màn TA và màn sinh viên).

## 1. Chốt nhanh

- **Giữ** màu xanh teal, font IBM Plex, CSS viết tay và toàn bộ backend. Nền hiện tại đã gọn, không cần làm lại.
- **Dồn sức vào 2 màn được demo nhiều nhất:** TA duyệt hàng chờ và sinh viên xem kết quả. Màn khác chỉ chỉnh nhẹ.
- **Thêm đúng 1 thư viện:** `prism-react-renderer`, để tô màu code C++. Đã đo: JS nén gzip tăng từ 93 kB lên 121 kB.
- **Không đổi API, database, quyền.** Mọi dữ liệu cần cho UI mới đã có sẵn trong response.
- **Dừng code UI lúc 22:00 Chủ nhật 03/01.** PR nào chưa merge thì bỏ, demo bằng UI cũ.

## 2. UI hiện tại đang vướng gì

Mình chạy bản mới nhất ở máy với dữ liệu mẫu rồi xem từng màn.

| #   | Màn             | Vấn đề thấy được                                                                                   | Mức |
| --- | --------------- | -------------------------------------------------------------------------------------------------- | --- |
| 1   | TA duyệt        | Khung code luôn mở ở dòng 1. Bằng chứng ở **dòng 28 bị khuất**, phải tự cuộn                       | Cao |
| 2   | TA duyệt        | Mỗi mục là một thẻ cao gần hết màn hình, xếp dọc. Nhiều mục là phải cuộn rất dài                   | Cao |
| 3   | TA duyệt        | Thông báo nằm ở đầu trang. Đang cuộn xuống mà bấm nút thì **không thấy kết quả**                   | Cao |
| 4   | TA duyệt        | Publish bị từ chối mới biết còn thiếu gì. Người xem demo dễ tưởng là lỗi                           | Cao |
| 5   | Sinh viên       | Điểm chỉ là một nhãn nhỏ lẫn giữa `judged`, `AC`. Đây là thứ sinh viên cần thấy nhất               | Cao |
| 6   | Sinh viên       | Cột trái ghi `Draft`, trang chính lại ghi `In Review` cho cùng một lab                             | Vừa |
| 7   | Sinh viên       | Code bằng chứng và lỗi biên dịch hiện bằng font chữ thường, mất căn cột                            | Vừa |
| 8   | Sinh viên       | Lab đã đóng vẫn hiện ô nhập code to, trống. Có chữ nội bộ `(FAQ-08)`                               | Vừa |
| 9   | Chung           | Đề bài hiện nguyên dấu backtick: `` `std::sort` ``                                                 | Vừa |
| 10  | Chung           | Font code nối ký tự: `<=` hiện thành `≤`. Với trang chấm code thì dễ hiểu nhầm                     | Vừa |
| 11  | TA, tab bài nộp | Mục đạt vẫn ghi `pass (-3)`, trông như bị trừ điểm                                                 | Vừa |
| 12  | Chung           | Nút Refresh lệch hàng với tiêu đề; màn chưa chọn lab gần như trống; topbar vỡ dòng trên điện thoại | Nhẹ |

## 3. Chia việc

Mỗi người làm UI của đúng phần mình đã phụ trách. Mỗi file chỉ có **một** người sửa.

### Bước 0: nền chung (Thắng, 23120353), merge trước trưa 02/01

| Việc                                                                                                       | File                                |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Tách `styles.css` thành `styles/base.css`, `review.css`, `student.css`. Chỉ di chuyển, không đổi giao diện | `web/src/styles/`                   |
| Chuyển `pillClassForVerdict` ra khỏi `ReviewItemCard.tsx`, vì trang sinh viên cũng dùng                    | `web/src/utils/verdict.ts`          |
| `InlineCode`: tách chuỗi theo backtick thành thẻ `<code>` (#9)                                             | `web/src/components/InlineCode.tsx` |
| Tắt nối ký tự trong font code (#10)                                                                        | `styles/base.css`                   |

Hai bạn còn lại chỉ bắt đầu sửa file sau khi bước này đã merge.

### Việc A: màn TA duyệt (23120396)

Nối với phần đã làm: luật cứng, guardrail evidence, human gate.

| Việc                                                                                | File                                                  | Độ khó       |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------ |
| Tô màu C++ và **tự cuộn tới dòng bằng chứng đầu tiên** (#1)                         | `CodeViewer.tsx`                                      | Vừa          |
| Chia đôi: danh sách mục bên trái, chi tiết bên phải. Duyệt xong tự sang mục kế (#2) | `ReviewQueuePanel.tsx` (mới), `ReviewItemCard.tsx`    | **Khó nhất** |
| Dải "điều kiện Publish": hạn nộp, bài đang chấm, mục chưa duyệt, mẫu 10% (#4)       | `PublishGate.tsx` (mới), `utils/publishGate.ts` (mới) | Vừa          |
| Chỉ hiện mức trừ khi verdict không phải `pass` (#11)                                | `TaLabDetailPage.tsx`                                 | Dễ           |

### Việc B: màn sinh viên và khiếu nại (23120394)

Nối với phần đã làm: khiếu nại, luật chỉ tính bài cuối.

| Việc                                                                                            | File                                                          | Độ khó |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------ |
| Thanh tiến trình: nộp → chấm test → TA duyệt → công bố                                          | `SubmissionSteps.tsx` (mới), `utils/submissionStage.ts` (mới) | Vừa    |
| Điểm chữ lớn kèm phép tính `10 − 3 (C1)` (#5)                                                   | `StudentLabPage.tsx`                                          | Dễ     |
| Bài cũ thu gọn bằng thẻ `<details>` có sẵn của HTML                                             | `StudentLabPage.tsx`                                          | Dễ     |
| Code bằng chứng, lỗi biên dịch dùng font code; ẩn ô nộp khi lab đã đóng; bỏ `(FAQ-08)` (#7, #8) | `StudentLabPage.tsx`, `student.css`                           | Dễ     |
| Lịch sử khiếu nại dạng dòng thời gian, có màu theo hành động                                    | `AppealStatus.tsx`, `AppealReviewCard.tsx`                    | Dễ     |

### Việc C: khung chung và các màn còn lại (Thắng, 23120353)

| Việc                                                                                                | File                                 | Độ khó |
| --------------------------------------------------------------------------------------------------- | ------------------------------------ | ------ |
| Thông báo nổi cố định ở góc. Tin thành công tự tắt sau 5 giây, **tin lỗi giữ tới khi bấm tắt** (#3) | `AlertBanner.tsx`                    | Dễ     |
| Cột trái: sửa nhãn `Draft` cho sinh viên, canh lại nút Refresh (#6, #12)                            | `LabSidebar.tsx`                     | Dễ     |
| Topbar gọn trên điện thoại; màn trống có hướng dẫn bước tiếp theo                                   | `Topbar.tsx`, `EmptyState.tsx` (mới) | Dễ     |
| Canh lại form tạo lab, trang admin và trang đăng nhập                                               | 3 trang tương ứng                    | Dễ     |

`EmptyState` do Thắng viết; A và B tự gắn vào trang của mình.

## 4. ⚠ Chỗ dễ hỏng khi làm

| Chỗ                    | Rủi ro                                                                               | Cách làm đúng                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Nút Publish            | Thấy còn mục chưa duyệt rồi **khoá nút** thì không demo được cảnh server từ chối 409 | Luôn cho bấm. Dải điều kiện chỉ để xem, **server vẫn là bên quyết định**                                                             |
| Mẫu 10%                | UI ghi "đã đủ điều kiện" là sai, vì mẫu chỉ được rút lúc bấm Publish                 | Ghi rõ "rút khi bấm Publish"                                                                                                         |
| Tự cuộn tới bằng chứng | Trang tải lại dữ liệu mỗi 1,5–5 giây. Cuộn theo mỗi lần tải thì màn hình giật        | Chỉ cuộn khi đổi mục (`reviewId`), và chỉ cuộn trong khung code                                                                      |
| Chia đôi hàng chờ      | Đổi sang mục khác làm **mất ghi chú và dòng đã chọn**. UI cũ không bị                | Lưu bản nháp theo `reviewId` ở `ReviewQueuePanel`                                                                                    |
| Tô màu code            | Test cấm `innerHTML` trong `web/src`                                                 | Render từng token bằng `<span>`. Đã kiểm: `innerHTML` trong thư viện chỉ nằm ở phần tải ngôn ngữ cho Markdown, không chạy khi tô C++ |
| Kịch bản demo bước 6   | Lệnh `document.querySelector('.mono-chip').title` lấy mã bài nộp từ giao diện        | Giữ class `mono-chip` cùng `title`, và mã bài nộp phải là chip **đầu tiên** của trang                                                |
| Tên nút                | Kịch bản demo và video nhắc đúng tên nút                                             | Giữ nguyên `Mark Pass`, `Confirm Violation`, `Publish Marks`, `Appeal`, `Send Appeal`                                                |

## 5. Không làm, và vì sao

| Bỏ                         | Lý do                                                                         |
| -------------------------- | ----------------------------------------------------------------------------- |
| Tailwind, shadcn, MUI      | Phải viết lại gần hết JSX. Thêm nhiều code không cần thiết cho một app ít màn |
| Monaco, CodeMirror         | Nặng, trong khi sinh viên chủ yếu dán code từ máy                             |
| Chế độ tối                 | Phải kiểm gấp đôi mọi màn, không giúp phần demo                               |
| Thư viện animation, icon   | CSS và chữ đã đủ                                                              |
| Đổi polling sang WebSocket | Không phải việc UI, polling hiện đủ dùng                                      |

## 6. Lịch

| Ngày     | Việc                                                                       | Xong khi                         |
| -------- | -------------------------------------------------------------------------- | -------------------------------- |
| T6 01/01 | Cả nhóm xem mockup, chốt phân vai. Mọi người `git pull`                    | Cả ba đồng ý                     |
| T7 02/01 | Trưa: merge bước 0. Chiều: A, B, C làm song song                           | Bước 0 nhìn **giống hệt** bản cũ |
| CN 03/01 | Mở 3 PR, review chéo, merge. **22:00 dừng**                                | CI xanh                          |
| T2 04/01 | Đi đủ 6 bước walkthrough, chụp lại ảnh, deploy thử                         | 6 bước đạt, không cần F5         |
| T3 05/01 | Chỉ sửa lỗi. Commit báo cáo, gắn tag, deploy bản cuối, **nộp trước 22:00** | `/version` đúng commit đã nộp    |

**Git:** mỗi người một nhánh cắt từ `origin/main`: `feat/ui-base`, `feat/ui-ta-review`, `feat/ui-student`, `feat/ui-shell`. Mỗi dòng trong bảng việc là một commit, do chính người làm commit.

**Lưu ý CI và deploy:**

- Mỗi PR đều chạy eval bằng Gemini thật. Gom sửa xong hãy push để đỡ tốn quota.
- CI chỉ chạy theo tag từ `pa2` tới `pa5`. Nếu dùng tag `pa6` thì phải thêm vào `.github/workflows/ci.yml`.
- Deploy làm web ngừng 1–2 phút. Nếu hỏng: `sudo leetkob-rollback`.

## 7. Kiểm tra trước khi merge

1. `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, `npm run build` đều đạt.
   - ESLint đang **bỏ qua** `web/**`, nên lint xanh không nói gì về code UI. Phần này dựa vào typecheck và test.
2. Viết test cho logic thuần, không cần thư viện test giao diện:
   - `publishGate`: còn hạn, đang chấm, còn mục chưa duyệt, đủ điều kiện.
   - `submissionStage`: queued, judging, judged, error, WA, đã công bố, bài bị thay thế.
   - `splitInlineCode`: không có backtick, nhiều backtick, backtick lẻ.
   - File trong `web/src/utils` được test gọi tới phải import có đuôi `.js`, ví dụ `'../types/api.js'`. Thiếu đuôi thì test vẫn chạy nhưng `npm run typecheck` báo lỗi TS2835 (đã thử).
   - File trong `/test` cần Thắng duyệt theo CODEOWNERS.
3. Xem bằng mắt ở độ rộng 1366 và 375, và thử Chrome zoom 125% vì khi demo sẽ chia sẻ màn hình.
4. Dùng phím Tab đi hết màn TA. Dòng code đang là `<div onClick>`, bàn phím không chọn được; đổi sang `<button>`.
5. Cập nhật `docs/walkthrough/README.md` nếu vị trí nút thay đổi, và ghi AI-LOG đúng những gì AI đã làm.
