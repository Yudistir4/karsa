import { describe, expect, it } from "vitest";
import { nearestSlot, place, slotOf } from "./board-order";

describe("celah terdekat di kolom", () => {
  // Tiga kartu setinggi 80, 120, 60 dengan jarak 6: puncak celahnya 0, 86, 212, 278.
  const find = (top: number) => nearestSlot([80, 120, 60], 6, top);
  it("kartu yang belum digeser tetap di tempatnya, berapa pun tingginya", () => {
    expect([0, 86, 212, 278].map(find)).toEqual([0, 1, 2, 3]);
  });
  it("pindah setelah lewat setengah kartu tetangganya", () => {
    expect([42, 44, 148, 150].map(find)).toEqual([0, 1, 1, 2]);
  });
  it("di luar kolom berarti paling atas atau paling bawah", () => {
    expect([find(-500), find(5000), nearestSlot([], 6, 300)]).toEqual([0, 3, 0]);
  });
});

describe("menaruh kartu", () => {
  const order = { a: ["1", "2", "3"], b: ["4"] };
  it("di kolom yang sama dan ke kolom lain", () => {
    expect(place(order, "1", { columnId: "a", index: 2 })).toEqual({ a: ["2", "3", "1"], b: ["4"] });
    expect(place(order, "1", { columnId: "b", index: 0 })).toEqual({ a: ["2", "3"], b: ["1", "4"] });
  });
  it("menaruh kembali di tempat asal tidak mengubah apa pun", () => {
    expect(place(order, "2", slotOf(order, "2")!)).toEqual(order);
  });
});
