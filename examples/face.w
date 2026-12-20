# face.w - กล้องสด บอกอารมณ์จากใบหน้าแบบ real-time  (World v0.5: ใช้ world.js + library ของ Python ผ่าน use py)
# รัน:  node world.js face.w
# ปิดโปรแกรม: คลิกปุ่มแดง CLOSE บนภาพ หรือกด q / ESC
#
# ติดตั้ง (ครั้งเดียว) ต้องเป็น opencv เวอร์ชัน 4 แบบมีหน้าต่าง (ไม่ใช่ headless):
#   pip3 uninstall -y opencv-python opencv-python-headless opencv-contrib-python opencv-contrib-python-headless
#   pip3 install deepface tf-keras
#   pip3 install "opencv-python<5"
#   python3 -c "import cv2; print(cv2.__version__)"    # ต้องขึ้น 4.x.x
use py.cv2
use py.deepface

let thai = {
  happy: "ยิ้มแย้มแจ่มใสเลยคู่หู 😄",
  sad: "ดูเศร้าๆ นะ เป็นอะไรไหม 😢",
  angry: "หน้าดูหงุดหงิด ใครทำอะไรอยู่ 😠",
  surprise: "ตกใจอะไรมา 😲",
  fear: "ดูกังวลๆ นะ 😨",
  disgust: "หน้าเหมือนเจออะไรแย่ๆ 🤢",
  neutral: "หน้านิ่งๆ สงบดี 😐"
}

# บนภาพใช้ภาษาอังกฤษ (ฟอนต์ของ opencv ไม่รองรับไทย) ส่วนข้อความไทยจะพิมพ์ใน Terminal
fn label(emo: Text): Text = emo.upper()

# อ่านอารมณ์จากภาพ: ไม่เจอหน้า = nil
fn analyze(frame): Map? {
  let res = attempt(() => deepface.DeepFace.analyze(frame, ["emotion"]))
  if res == nil or len(res) == 0 { return nil }
  return res[0]
}

fn main() {
  let ver: Text = cv2.__version__
  if ver.split(".")[0] == "5" {
    say("opencv เวอร์ชัน {ver} ใช้กับ deepface ไม่ได้ ให้ติดตั้งเวอร์ชัน 4 ตามคำสั่งด้านบนของไฟล์นี้")
    return
  }
  let info: Text = cv2.getBuildInformation()
  if not info.upper().has("COCOA") and not info.upper().has("GTK") and not info.upper().has("QT") {
    say("⚠️ opencv ตัวนี้น่าจะเป็นแบบ headless หน้าต่างกล้องอาจไม่ขึ้น (ติดตั้ง opencv-python ตัวธรรมดาแทน)")
  }

  let running = true
  let emo = ""
  let conf = 0
  let shown = ""
  let n = 0

  # คลิกปุ่ม CLOSE (พื้นที่ x 10-160, y 10-52) เพื่อปิด  (opencv เรียกฟังก์ชันนี้เองตอนคลิก)
  fn on_mouse(event, x, y, flags, param) {
    if event == 1 and x >= 10 and x <= 160 and y >= 10 and y <= 52 {
      running = false
    }
  }

  say("กำลังเปิดกล้อง... หน้าต่างภาพสดจะขึ้นมา (ถ้าไม่เห็น ลองหาหลังหน้าต่าง Terminal)")
  let cam = cv2.VideoCapture(0)
  cv2.namedWindow("World Camera")
  cv2.setMouseCallback("World Camera", on_mouse)

  while running {
    let r = cam.read()
    if not r[0] {
      say("อ่านภาพจากกล้องไม่ได้ ตรวจสอบสิทธิ์กล้องของ Terminal ใน System Settings > Privacy > Camera")
      running = false
    } else {
      let frame = cv2.flip(r[1], 1)
      n = n + 1

      # วิเคราะห์อารมณ์ทุก 20 เฟรม
      if n % 20 == 1 {
        let top = analyze(frame)
        if top != nil {
          emo = top["dominant_emotion"]
          conf = int(top["emotion"][emo])
        } else {
          emo = ""
        }
      }

      let text = match emo {
        "" => "NO FACE"
        _ => "{label(emo)} {conf}%"
      }

      # พิมพ์ข้อความไทยใน Terminal เมื่ออารมณ์เปลี่ยน
      if emo != shown {
        shown = emo
        if emo != "" { say(thai[emo] ?? emo) }
      }

      let h = frame.shape[0]
      cv2.rectangle(frame, tuple([10, 10]), tuple([160, 52]), tuple([0, 0, 255]), -1)
      cv2.putText(frame, "CLOSE (q)", tuple([20, 38]), cv2.FONT_HERSHEY_SIMPLEX, 0.7, tuple([255, 255, 255]), 2)
      cv2.putText(frame, text, tuple([10, h - 20]), cv2.FONT_HERSHEY_SIMPLEX, 1.2, tuple([0, 255, 0]), 3)
      cv2.imshow("World Camera", frame)

      let k = cv2.waitKey(1) % 256
      if k == 113 or k == 27 { running = false }
    }
  }

  cam.release()
  cv2.destroyAllWindows()
  cv2.waitKey(1)
  say("ปิดกล้องแล้ว 👋")
}

main()
