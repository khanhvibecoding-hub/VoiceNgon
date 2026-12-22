import assert from "node:assert/strict";
import test from "node:test";
import { looksVietnamese, normalizeVietnameseText, readNumber } from "./vietnamese-text.js";

test("đọc số theo quy tắc tiếng Việt", () => {
  assert.equal(readNumber("0"), "không");
  assert.equal(readNumber("15"), "mười lăm");
  assert.equal(readNumber("21"), "hai mươi mốt");
  assert.equal(readNumber("24"), "hai mươi tư");
  assert.equal(readNumber("105"), "một trăm lẻ năm");
  assert.equal(readNumber("1005"), "một nghìn không trăm lẻ năm");
  assert.equal(readNumber("2026"), "hai nghìn không trăm hai mươi sáu");
  assert.equal(readNumber("1000001"), "một triệu không trăm lẻ một");
  assert.equal(readNumber("1500000"), "một triệu năm trăm nghìn");
});

test("ngày, giờ, tiền, phần trăm và đơn vị", () => {
  assert.equal(normalizeVietnameseText("Ngày 21/10/2026"), "Ngày hai mươi mốt tháng mười năm hai nghìn không trăm hai mươi sáu");
  assert.equal(normalizeVietnameseText("Hôm nay là ngày 21/10/2026, mở lúc 8h30"), "Hôm nay là ngày hai mươi mốt tháng mười năm hai nghìn không trăm hai mươi sáu, mở lúc tám giờ ba mươi phút");
  assert.equal(normalizeVietnameseText("Hẹn 21/10/2026"), "Hẹn ngày hai mươi mốt tháng mười năm hai nghìn không trăm hai mươi sáu");
  assert.equal(normalizeVietnameseText("Từ tháng 10/2026"), "Từ tháng mười năm hai nghìn không trăm hai mươi sáu");
  assert.equal(normalizeVietnameseText("Sinh nhật 5/3"), "Sinh nhật ngày năm tháng ba");
  assert.equal(normalizeVietnameseText("Lúc 14h30"), "Lúc mười bốn giờ ba mươi phút");
  assert.equal(normalizeVietnameseText("Lúc 9h"), "Lúc chín giờ");
  assert.equal(normalizeVietnameseText("Giá 1.500.000đ"), "Giá một triệu năm trăm nghìn đồng");
  assert.equal(normalizeVietnameseText("Tăng 3,5%"), "Tăng ba phẩy năm phần trăm");
  assert.equal(normalizeVietnameseText("Nặng 50kg"), "Nặng năm mươi ki lô gam");
  assert.equal(normalizeVietnameseText("Cao 30°C"), "Cao ba mươi độ xê");
});

test("số điện thoại đọc từng chữ số, khoảng và viết tắt", () => {
  assert.equal(normalizeVietnameseText("Gọi 0912345678"), "Gọi không chín một hai ba bốn năm sáu bảy tám");
  assert.equal(normalizeVietnameseText("Từ 10-20 người"), "Từ mười đến hai mươi người");
  assert.equal(normalizeVietnameseText("Ở TP.HCM và UBND"), "Ở thành phố Hồ Chí Minh và Ủy ban nhân dân");
});

test("giữ nguyên số trong từ, bỏ markdown và emoji", () => {
  assert.equal(normalizeVietnameseText("**Xin chào** 😀"), "Xin chào");
  assert.equal(normalizeVietnameseText("Mã A1 và mp3"), "Mã A1 và mp3");
  assert.equal(normalizeVietnameseText("Chuỗi Unicode tổ hợp".normalize("NFD")), "Chuỗi Unicode tổ hợp");
});

test("nhận diện văn bản tiếng Việt", () => {
  assert.equal(looksVietnamese("hello", "vi"), true);
  assert.equal(looksVietnamese("hello", "en"), false);
  assert.equal(looksVietnamese("xin chào", "auto"), true);
  assert.equal(looksVietnamese("hello world", "auto"), false);
});
