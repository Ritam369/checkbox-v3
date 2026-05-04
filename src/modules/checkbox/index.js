import { publisher, subscriber, readwriteRedis } from "./redis-connection.js";
import { verifyToken } from "../../common/utils/user-token.js";

const CHECKBOX_COUNT = 1000;
const CHECKBOX_STATE_KEY = "checkbox-state";

// Each checkbox state is now an object: { checked: boolean, firstName: string | null }
// firstName is the name of the last user who changed that checkbox
const defaultState = () =>
  new Array(CHECKBOX_COUNT).fill({ checked: false, firstName: null });

/**
 * GET /checkboxes
 * Returns the full checkbox state array — used on initial page load.
 * Exported so it can be registered as a route handler in the root index.js.
 */
export async function getCheckboxes(req, res) {
  const existingState = await readwriteRedis.get(CHECKBOX_STATE_KEY);
  if (existingState) { //If any checkbox state changed
    const remoteData = JSON.parse(existingState);
    res.json({ checkboxes: remoteData });
  } else {
    res.json({ checkboxes: defaultState() });
  }
}

/**
 * Attaches Socket.IO authentication middleware and event handlers to the io instance.
 * Called once from the main index.js during server setup.
 */
export async function initCheckbox(io) {
  // Socket.IO middleware — runs before the "connection" event
  // Reads the JWT from the httpOnly cookie sent on the WebSocket handshake
  io.use(async (socket, next) => {
    const cookieHeader = socket.handshake.headers.cookie;

    if (!cookieHeader) {
      console.log(`Socket ${socket.id} rejected: no cookie`);
      return next(new Error("Authentication required"));
    }

    // Parse the cookie string manually (cookie-parser is for express, not socket.io)
    const cookies = Object.fromEntries(
      cookieHeader.split(";").map((c) => {
        const [k, ...v] = c.trim().split("=");
        return [k, v.join("=")];
      }),
    );

    const token = cookies["auth_token"];

    if (!token) {
      console.log(`Socket ${socket.id} rejected: no token cookie`);
      return next(new Error("Authentication required"));
    }

    try {
      const claims = await verifyToken(token);
      // Attach user info to the socket for use in event handlers
      socket.user = {
        id: claims.sub,
        firstName: claims.name,
        email: claims.email,
      };
      console.log(
        `Socket ${socket.id} authenticated as ${socket.user.firstName} (${socket.user.email})`,
      );
      next();
    } catch (err) {
      console.log(`Socket ${socket.id} rejected: invalid token —`, err.message);
      next(new Error("Invalid or expired token"));
    }
  });

  await subscriber.subscribe("internal-server:checkbox:change");

  subscriber.on("message", (channel, message) => {
    if (channel === "internal-server:checkbox:change") {
      const { id, checked, firstName } = JSON.parse(message);
      const index = parseInt(id.split("-")[1]);
      // Broadcast the change to all connected clients
      io.emit("server:checkbox:change", { id, checked, firstName });
    }
  });

  io.on("connection", (socket) => {
    console.log(
      `A user connected ${socket.id} — ${socket.user.firstName} (${socket.user.email})`,
    );

    socket.on("client:checkbox:change", async (data) => {
      console.log(`Checkbox changed by ${socket.user.firstName} (${socket.id}):`, data);

      // Rate limiting: 1 change per second per socket
      const lastOperationTime = await readwriteRedis.get(
        `last-operation-time:${socket.id}`,
      ); //Using read-write channel, we can get last-operation-time of a particular socket or set it using the key

      if (lastOperationTime) {
        const timeElapsed = Date.now() - lastOperationTime;
        if (timeElapsed < 1000) {
          io.to(socket.id).emit("server:error:rate-limit", {
            error: `Please wait 1 seconds before changing another checkbox`,
          });
          return;
        }
      }
      await readwriteRedis.set(
        `last-operation-time:${socket.id}`,
        Date.now(),
      );

      const existingState = await readwriteRedis.get(CHECKBOX_STATE_KEY); //using read-write channel, we can get the existing states or set states of checkboxes based on the key

      if (existingState) {
        const remoteData = JSON.parse(existingState);
        const index = parseInt(data.id.split("-")[1]);

        // Store the checked state along with the firstName of the user who changed it
        remoteData[index] = {
          checked: data.checked,
          firstName: data.checked ? socket.user.firstName : null,
        };

        await readwriteRedis.set(CHECKBOX_STATE_KEY, JSON.stringify(remoteData));
      } else {
        // First ever change — initialise the full state array then apply this change
        const fresh = defaultState();
        const index = parseInt(data.id.split("-")[1]);
        fresh[index] = {
          checked: data.checked,
          firstName: data.checked ? socket.user.firstName : null,
        };
        await readwriteRedis.set(CHECKBOX_STATE_KEY, JSON.stringify(fresh));
      }

      await publisher.publish(
        "internal-server:checkbox:change",
        JSON.stringify({ id: data.id, checked: data.checked, firstName: socket.user.firstName }),
      );
    });

    socket.on("disconnect", () => {
      console.log(`A user disconnected ${socket.id}`);
    });
  });
}
