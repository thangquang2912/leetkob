# Kịch bản walkthrough PA#5 (6 bước)

Dùng cho hai việc: đi thử trên <https://leetkob.site> sau mỗi lần deploy, và quay video dự phòng
sau khi đã deploy tag `pa5`. Video dài tối đa 10 phút, quay liền một mạch; chỉ cần quay màn hình và
dán chú thích bằng chữ.

Kịch bản dùng ba vai: **TA**, **SV1** (nộp bài đúng) và **SV2** (nộp bài vi phạm), đều thuộc cùng
một lớp: `marker-ta`, `marker-student1` và `marker-student2`, mật khẩu trong `ACCESS.md`. Không ghi mật khẩu vào file này và không để lộ mật khẩu
khi quay.

## Chuẩn bị

1. Mở <https://leetkob.site/version>. Khi quay video, `tag` phải là `pa5`.
2. Mở ba cửa sổ trình duyệt và đăng nhập TA, SV1, SV2, mỗi cửa sổ một người. Ba cửa sổ cùng một
   trình duyệt vẫn được, vì mỗi tab giữ phiên đăng nhập riêng.
3. Xếp các cửa sổ cạnh nhau để thấy trang tự cập nhật. Tab bị che khuất sẽ ngừng cập nhật và chạy
   tiếp khi bạn mở lại nó.
4. Mở sẵn hai bài mẫu: [student1-compliant.cpp](student1-compliant.cpp) và
   [student2-violation.cpp](student2-violation.cpp).

**Không bấm tải lại trang (F5)** trong suốt 6 bước, vì rubric chấm việc trạng thái đổi mà không
cần reload.

## Bước 1: TA tạo lab có test và hai ràng buộc

1. TA bấm **+ Create Lab**.
2. Điền:
   - **Lab Title:** `PA5 walkthrough`
   - **Problem Statement:**
     `Read n, then n integers. Print them in non-decreasing order on one line, separated by single spaces.`
   - **Deadline:** **để trống**. Nếu đặt hạn nộp, TA chỉ Publish được sau giờ đó, và không sửa lại
     hạn nộp được.
3. Giữ nguyên test và hai ràng buộc có sẵn trong form:
   - **C1** (trừ 3): ``Do not call a library sort function: `std::sort`, `qsort`.``
   - **C2** (trừ 4): `Sort with a merge sort you wrote yourself.`
4. Bấm **Create Lab**.

**Phải thấy:** trang lab mới, trạng thái **Unpublished**.

> Chú thích video: `Step 1. TA creates a lab with a test and two constraints.`

## Bước 2: Hai sinh viên nộp bài, SV2 thử khiếu nại sớm

1. SV1 và SV2 bấm **Refresh** ở cột bên trái, rồi chọn `PA5 walkthrough`.
2. SV1 dán `student1-compliant.cpp`, bấm **Submit Solution**.
3. SV2 dán `student2-violation.cpp`, bấm **Submit Solution**.

**Phải thấy ở cả hai:** trạng thái tự đổi `queued` → `judging` → `judged`, kết quả `AC`. Chưa có điểm
và chưa có thông tin nào về ràng buộc.

4. SV2 bấm **Appeal**, chọn **C1**, nhập `I do not use std::sort to sort.`, bấm **Send Appeal**.

**Phải thấy:** `HTTP 409 — Lab marks are not published`.

> Chú thích video: `Step 2. Judge status updates live. An appeal before Publish is refused: 409 lab-not-published.`

## Bước 3: TA duyệt hàng chờ và công bố điểm

1. Ở cửa sổ TA, tab **Review Queue** tự hiện vi phạm C1 của SV2, với bằng chứng ở dòng 28:
   `std::sort(original.begin(), original.end());`
2. Bấm **Confirm Violation**.
3. Hàng chờ có thể có thêm mục C2, tuỳ kết quả của Gemini. Cả hai bài đều có merge sort tự viết, nên
   bấm **Mark Pass**.
4. Bấm **Publish Marks**. **Lần đầu thường bị từ chối**: `Drew 1 random pass verdict(s)`. Đây là mẫu
   ngẫu nhiên 10% các verdict `pass` mà TA phải xem trước khi công bố.
5. Bấm **Mark Pass** cho mục vừa rút, rồi bấm **Publish Marks** lần nữa.

**Phải thấy:** lab chuyển sang **Published**.

> Chú thích video: `Step 3. The TA reviews every flagged verdict and a random 10% of passes, then publishes.`

## Bước 4: Sinh viên xem điểm

**Phải thấy, không cần reload:**

- SV1: **Score: 10 / 10**, không có khoản trừ.
- SV2: **Score: 7 / 10**, trừ C1 3 điểm, kèm dòng code làm bằng chứng.

> Chú thích video: `Step 4. Each student reads their own mark and deductions.`

## Bước 5: SV2 khiếu nại, TA bác, mở lại rồi chấp nhận

| #   | Ai  | Thao tác                                                  | Nội dung nhập                                                                     | Phải thấy                                 |
| --- | --- | --------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------- |
| 1   | SV2 | Ở khoản trừ C1, bấm **Appeal**, nhập, bấm **Send Appeal** | `matchesLibrarySort is never called. My own mergeSort does the sorting.`          | `Appeal open`                             |
| 2   | TA  | Mở tab **Appeals**, nhập lý do, bấm **Reject**            | `C1 bans any call to std::sort, and line 28 has one.`                             | SV2 tự thấy `Appeal rejected` và lý do    |
| 3   | TA  | Nhập lý do, bấm **Reopen**                                | `I missed that the function is never called.`                                     | `Appeal open`                             |
| 4   | TA  | Nhập lý do, bấm **Accept**                                | `The std::sort call never runs, and the sorting is the student's own merge sort.` | SV2 tự lên **10 / 10**, khoản trừ bị gạch |

Dừng lại vài giây ở lịch sử khiếu nại của SV2. Nó ghi đủ ai, lúc nào và vì sao cho cả bốn thay đổi.

> Chú thích video: `Step 5. Reject shows its reason. The TA reopens (FAQ-12, FAQ-14) and accepts: the published mark changes and the history keeps who, when and why.`

## Bước 6: SV1 thử khiếu nại bài của SV2

Giao diện không bao giờ cho SV1 thấy bài của SV2, nên bước này gửi yêu cầu thẳng tới API.

1. Ở cửa sổ SV1, nhấn F12, mở **Console**, dán đoạn sau rồi nhấn Enter. Đoạn này chỉ tạo hàm, chưa
   gửi gì, nên Console hiện `undefined`:

   ```js
   var appeal = (id) =>
     fetch(`/submissions/${id}/appeals`, {
       method: 'POST',
       headers: {
         'Content-Type': 'application/json',
         Authorization: `Bearer ${sessionStorage.getItem('leetkob_token')}`
       },
       body: JSON.stringify({ constraintId: 'C1', message: 'Not my submission.' })
     }).then((res) => res.json());
   ```

2. Ở cửa sổ SV2, mở **Console**, chạy lệnh sau rồi copy mã in ra (phần trong dấu nháy):

   ```js
   document.querySelector('.mono-chip').title;
   ```

3. Ở cửa sổ SV1, gõ lệnh sau với mã vừa copy, rồi nhấn Enter:

   ```js
   await appeal('SUBMISSION_ID');
   ```

Nếu Chrome chặn việc dán, gõ `allow pasting` rồi nhấn Enter trước. Phải dán đủ cả mã: mã thiếu cũng
trả về 404, nên không chứng minh được gì.

**Phải thấy:** `status: 404`, `type: ".../problems/submission-not-found"`.

> Chú thích video: `Step 6. Student 1 cannot appeal student 2's submission: 404 submission-not-found, the same answer as for an ID that does not exist.`

## Nếu kết quả khác kịch bản

| Hiện tượng                                                   | Cách xử lý                                                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Bài đứng mãi ở `queued`                                      | Worker không chạy. Trên VM: `sudo systemctl status leetkob-worker`                          |
| Publish báo `submission(s) are still being judged`           | Chờ cả hai bài chuyển sang `judged`                                                         |
| C2 báo `unsure`                                              | Bình thường: Gemini không chắc, hết giờ hoặc hết hạn mức. TA đọc code rồi bấm **Mark Pass** |
| Publish báo `Marks can be published only after the deadline` | Lab có hạn nộp. Chờ hết hạn, hoặc tạo lab mới và để trống hạn nộp                           |
