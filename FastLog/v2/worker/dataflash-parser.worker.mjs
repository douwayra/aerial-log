import DataflashParser from "../../../modules/JsDataflashParser/parser.js"
import { installDataflashWorker } from "../dist/worker/dataflash-worker-runtime.js"

installDataflashWorker(self, () => new DataflashParser())
