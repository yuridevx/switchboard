const DIR = `${process.env.LAB_DIR}/`;
import fs from "node:fs";
export const L=f=>fs.readFileSync(DIR+f,"utf8").split("\n").filter(Boolean).map(JSON.parse);
